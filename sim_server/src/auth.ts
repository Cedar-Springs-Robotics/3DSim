import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { RedisKvStore } from './lib/redis.js';
import type { SessionInfo, UserPublic, UserRole, UserRecord } from './types.js';

export const USERNAME_REGEX = /^[a-zA-Z0-9._-]{2,32}$/;
export const MIN_PASSWORD_LENGTH = 6;
export const MAX_PASSWORD_LENGTH = 128;
export const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days

interface PersistedUsersFile {
  version: 1;
  users: UserRecord[];
}

interface PersistedSessionsFile {
  version: 1;
  sessions: SessionInfo[];
}

interface RateLimitEntry {
  failures: number[];
}

export interface AuthStoreOptions {
  dataDir: string;
  adminUsername?: string;
  adminPassword?: string;
  maxLoginFailures?: number;
  rateLimitWindowMs?: number;
  redis?: RedisKvStore | null;
  keyPrefix?: string;
}

export class AuthError extends Error {
  public readonly status: number;
  public readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export function toPublicUser(user: UserRecord): UserPublic {
  return {
    id: user.id,
    username: user.username,
    displayName: user.displayName,
    role: user.role,
    enabled: user.enabled,
    createdAt: user.createdAt,
    lastLoginAt: user.lastLoginAt,
  };
}

export function hashPassword(password: string, salt?: string): { salt: string; hash: string } {
  const actualSalt = salt ?? crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, actualSalt, 64, { N: 16384, r: 8, p: 1 });
  return { salt: actualSalt, hash: derived.toString('hex') };
}

export function verifyPassword(password: string, salt: string, expectedHashHex: string): boolean {
  try {
    const derived = crypto.scryptSync(password, salt, 64, { N: 16384, r: 8, p: 1 });
    const expected = Buffer.from(expectedHashHex, 'hex');
    if (derived.length !== expected.length) return false;
    return crypto.timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

export function sanitizeUsername(raw: unknown): string {
  if (typeof raw !== 'string') {
    throw new AuthError(400, 'INVALID_USERNAME', 'Username is required.');
  }
  const normalized = raw.trim().toLowerCase();
  if (!USERNAME_REGEX.test(normalized)) {
    throw new AuthError(
      400,
      'INVALID_USERNAME',
      'Username must be 2–32 characters (letters, numbers, ., _, -).',
    );
  }
  return normalized;
}

export function sanitizeDisplayName(raw: unknown, fallbackUsername: string): string {
  if (typeof raw !== 'string') return fallbackUsername;
  const cleaned = raw.trim().replace(/\s+/g, ' ').slice(0, 32);
  return cleaned.length > 0 ? cleaned : fallbackUsername;
}

export function validatePassword(raw: unknown): string {
  if (typeof raw !== 'string') {
    throw new AuthError(400, 'INVALID_PASSWORD', 'Password is required.');
  }
  if (raw.length < MIN_PASSWORD_LENGTH || raw.length > MAX_PASSWORD_LENGTH) {
    throw new AuthError(
      400,
      'INVALID_PASSWORD',
      `Password must be between ${MIN_PASSWORD_LENGTH} and ${MAX_PASSWORD_LENGTH} characters.`,
    );
  }
  return raw;
}

export class UserStore {
  private readonly usersFilePath: string;
  private readonly sessionsFilePath: string;
  private readonly redis: RedisKvStore | null;
  private readonly keyPrefix: string;
  private readonly adminUsername?: string;
  private readonly adminPassword?: string;
  private users = new Map<string, UserRecord>(); // key = user.id
  private sessions = new Map<string, SessionInfo>(); // key = token
  private loginFailures = new Map<string, RateLimitEntry>();
  private readonly maxLoginFailures: number;
  private readonly rateLimitWindowMs: number;
  private usersRemoteWriteChain: Promise<void> = Promise.resolve();
  private sessionsRemoteWriteChain: Promise<void> = Promise.resolve();

  constructor(options: AuthStoreOptions) {
    fs.mkdirSync(options.dataDir, { recursive: true });
    this.usersFilePath = path.join(options.dataDir, 'users.json');
    this.sessionsFilePath = path.join(options.dataDir, 'sessions.json');
    this.redis = options.redis ?? null;
    const rawPrefix = (options.keyPrefix ?? process.env.UPSTASH_REDIS_KEY_PREFIX ?? 'frc_sim').trim();
    this.keyPrefix = rawPrefix.length > 0 ? rawPrefix : 'frc_sim';
    this.adminUsername = options.adminUsername;
    this.adminPassword = options.adminPassword;
    this.maxLoginFailures = options.maxLoginFailures ?? 10;
    this.rateLimitWindowMs = options.rateLimitWindowMs ?? 15 * 60 * 1000;

    this.loadFromDisk();
    this.loadSessionsFromDisk();

    // When Upstash Redis is configured, defer initial admin seeding until
    // hydrateFromRedis() has checked remote storage so an ephemeral empty disk
    // never overwrites existing remote users.
    if (!this.redis) {
      this.seedAdminFromEnvIfEmpty();
    }
  }

  private get usersRedisKey(): string {
    return `${this.keyPrefix}:users:v1`;
  }

  private get sessionsRedisKey(): string {
    return `${this.keyPrefix}:sessions:v1`;
  }

  public isRemoteStorageEnabled(): boolean {
    return this.redis !== null;
  }

  private seedAdminFromEnvIfEmpty(): void {
    if (this.users.size === 0 && this.adminPassword && this.adminPassword.trim().length > 0) {
      const username = sanitizeUsername(this.adminUsername || 'admin');
      const password = validatePassword(this.adminPassword);
      this.createUserInternal(username, 'Admin', password, 'admin');
    }
  }

  private parseUsersPayload(raw: unknown): UserRecord[] {
    if (!raw) return [];
    let parsed: Partial<PersistedUsersFile> | null = null;
    if (typeof raw === 'string') {
      parsed = JSON.parse(raw) as Partial<PersistedUsersFile>;
    } else if (typeof raw === 'object') {
      parsed = raw as Partial<PersistedUsersFile>;
    }
    if (!parsed || !Array.isArray(parsed.users)) return [];
    const out: UserRecord[] = [];
    for (const rec of parsed.users) {
      if (
        rec &&
        typeof rec.id === 'string' &&
        typeof rec.username === 'string' &&
        typeof rec.passwordSalt === 'string' &&
        typeof rec.passwordHash === 'string'
      ) {
        out.push({
          id: rec.id,
          username: rec.username.toLowerCase(),
          displayName: typeof rec.displayName === 'string' ? rec.displayName : rec.username,
          role: rec.role === 'admin' ? 'admin' : 'player',
          enabled: rec.enabled !== false,
          passwordSalt: rec.passwordSalt,
          passwordHash: rec.passwordHash,
          createdAt: typeof rec.createdAt === 'string' ? rec.createdAt : new Date().toISOString(),
          lastLoginAt: typeof rec.lastLoginAt === 'string' ? rec.lastLoginAt : null,
        });
      }
    }
    return out;
  }

  private parseSessionsPayload(raw: unknown): { valid: SessionInfo[]; pruned: boolean } {
    if (!raw) return { valid: [], pruned: false };
    let parsed: Partial<PersistedSessionsFile> | null = null;
    if (typeof raw === 'string') {
      parsed = JSON.parse(raw) as Partial<PersistedSessionsFile>;
    } else if (typeof raw === 'object') {
      parsed = raw as Partial<PersistedSessionsFile>;
    }
    if (!parsed || !Array.isArray(parsed.sessions)) return { valid: [], pruned: false };
    const nowMs = Date.now();
    const valid: SessionInfo[] = [];
    let pruned = false;
    for (const s of parsed.sessions) {
      if (
        s &&
        typeof s.token === 'string' &&
        s.token.length >= 16 &&
        typeof s.userId === 'string' &&
        typeof s.expiresAtMs === 'number' &&
        s.expiresAtMs > nowMs
      ) {
        const user = this.users.get(s.userId);
        if (user && user.enabled) {
          valid.push({
            token: s.token,
            userId: s.userId,
            createdAtMs: typeof s.createdAtMs === 'number' ? s.createdAtMs : nowMs,
            expiresAtMs: s.expiresAtMs,
          });
          continue;
        }
      }
      pruned = true;
    }
    return { valid, pruned };
  }

  private enqueueRemoteWrite(kind: 'users' | 'sessions', key: string, payload: unknown): void {
    if (!this.redis) return;
    const redis = this.redis;
    const run = async () => {
      try {
        await redis.set(key, payload);
      } catch (err) {
        console.error(`[auth] Failed to persist ${kind} to Upstash Redis:`, err);
      }
    };
    if (kind === 'users') {
      this.usersRemoteWriteChain = this.usersRemoteWriteChain.then(run);
    } else {
      this.sessionsRemoteWriteChain = this.sessionsRemoteWriteChain.then(run);
    }
  }

  public async flushRemoteWrites(): Promise<void> {
    await Promise.all([this.usersRemoteWriteChain, this.sessionsRemoteWriteChain]);
  }

  /**
   * Hydrates users and active sessions from Upstash Redis when configured.
   * Safe to call unconditionally on startup (no-op in local-disk-only mode).
   */
  public async hydrateFromRedis(): Promise<void> {
    if (!this.redis) return;

    let remoteUsersLoaded = false;
    let remoteUsers: UserRecord[] = [];
    try {
      const rawUsers = await this.redis.get<PersistedUsersFile | string>(this.usersRedisKey);
      if (rawUsers !== null && rawUsers !== undefined) {
        remoteUsers = this.parseUsersPayload(rawUsers);
        remoteUsersLoaded = remoteUsers.length > 0;
      }
    } catch (err) {
      console.error('[auth] Failed to hydrate users from Upstash Redis; using local disk fallback:', err);
    }

    if (remoteUsersLoaded) {
      const merged = new Map<string, UserRecord>();
      const seenUsernames = new Set<string>();
      for (const rec of remoteUsers) {
        merged.set(rec.id, rec);
        seenUsernames.add(rec.username);
      }
      let addedLocalUsers = false;
      for (const localRec of this.users.values()) {
        if (!merged.has(localRec.id) && !seenUsernames.has(localRec.username)) {
          merged.set(localRec.id, localRec);
          seenUsernames.add(localRec.username);
          addedLocalUsers = true;
        }
      }
      this.users = merged;
      this.saveToDisk(addedLocalUsers);
    } else if (this.users.size > 0) {
      // Local disk has users while remote is empty — push initial snapshot to Redis.
      this.saveToDisk(true);
    } else {
      // Both remote and local are empty — seed initial admin from env if provided.
      this.seedAdminFromEnvIfEmpty();
    }

    let remoteSessionsLoaded = false;
    let remotePruned = false;
    let remoteSessions: SessionInfo[] = [];
    try {
      const rawSessions = await this.redis.get<PersistedSessionsFile | string>(this.sessionsRedisKey);
      if (rawSessions !== null && rawSessions !== undefined) {
        const parsed = this.parseSessionsPayload(rawSessions);
        remoteSessions = parsed.valid;
        remotePruned = parsed.pruned;
        remoteSessionsLoaded = true;
      }
    } catch (err) {
      console.error('[auth] Failed to hydrate sessions from Upstash Redis; using local disk fallback:', err);
    }

    const nowMs = Date.now();
    let localSessionPruned = false;
    for (const [token, session] of this.sessions.entries()) {
      const user = this.users.get(session.userId);
      if (session.expiresAtMs <= nowMs || !user || !user.enabled) {
        this.sessions.delete(token);
        localSessionPruned = true;
      }
    }

    if (remoteSessionsLoaded) {
      let addedLocalSessions = false;
      const mergedSessions = new Map<string, SessionInfo>();
      for (const s of remoteSessions) {
        mergedSessions.set(s.token, s);
      }
      for (const [token, s] of this.sessions.entries()) {
        if (!mergedSessions.has(token)) {
          mergedSessions.set(token, s);
          addedLocalSessions = true;
        }
      }
      this.sessions = mergedSessions;
      this.saveSessionsToDisk(remotePruned || addedLocalSessions);
    } else if (this.sessions.size > 0 || localSessionPruned) {
      this.saveSessionsToDisk(this.sessions.size > 0);
    }

    await this.flushRemoteWrites();
  }

  private loadFromDisk(): void {
    if (!fs.existsSync(this.usersFilePath)) return;
    try {
      const raw = fs.readFileSync(this.usersFilePath, 'utf8');
      for (const rec of this.parseUsersPayload(raw)) {
        this.users.set(rec.id, rec);
      }
    } catch (err) {
      console.error('[auth] Failed to load users.json:', err);
      throw err;
    }
  }

  private saveToDisk(syncRemote = true): void {
    const payload: PersistedUsersFile = {
      version: 1,
      users: Array.from(this.users.values()),
    };
    const tmpPath = `${this.usersFilePath}.${crypto.randomBytes(4).toString('hex')}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(payload, null, 2), { mode: 0o600 });
    fs.renameSync(tmpPath, this.usersFilePath);
    if (syncRemote) {
      this.enqueueRemoteWrite('users', this.usersRedisKey, payload);
    }
  }

  private loadSessionsFromDisk(): void {
    if (!fs.existsSync(this.sessionsFilePath)) return;
    try {
      const raw = fs.readFileSync(this.sessionsFilePath, 'utf8');
      const { valid, pruned } = this.parseSessionsPayload(raw);
      for (const s of valid) {
        this.sessions.set(s.token, s);
      }
      if (pruned) {
        // Never overwrite remote Redis during constructor disk load before hydration.
        this.saveSessionsToDisk(false);
      }
    } catch (err) {
      console.warn('[auth] Could not load sessions.json; starting with clean session store:', err);
    }
  }

  private saveSessionsToDisk(syncRemote = true): void {
    const nowMs = Date.now();
    const active: SessionInfo[] = [];
    for (const [token, session] of this.sessions.entries()) {
      if (session.expiresAtMs <= nowMs) {
        this.sessions.delete(token);
        continue;
      }
      active.push(session);
    }
    const payload: PersistedSessionsFile = {
      version: 1,
      sessions: active,
    };
    const tmpPath = `${this.sessionsFilePath}.${crypto.randomBytes(4).toString('hex')}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(payload), { mode: 0o600 });
    fs.renameSync(tmpPath, this.sessionsFilePath);
    if (syncRemote) {
      this.enqueueRemoteWrite('sessions', this.sessionsRedisKey, payload);
    }
  }

  public needsSetup(): boolean {
    return this.users.size === 0;
  }

  public countUsers(): number {
    return this.users.size;
  }

  private findByUsername(username: string): UserRecord | undefined {
    const lower = username.toLowerCase();
    for (const user of this.users.values()) {
      if (user.username === lower) return user;
    }
    return undefined;
  }

  private countEnabledAdmins(excludeUserId?: string): number {
    let count = 0;
    for (const user of this.users.values()) {
      if (user.id === excludeUserId) continue;
      if (user.role === 'admin' && user.enabled) count += 1;
    }
    return count;
  }

  private createUserInternal(
    username: string,
    displayName: string,
    password: string,
    role: UserRole,
  ): UserRecord {
    if (this.findByUsername(username)) {
      throw new AuthError(409, 'USERNAME_EXISTS', `Username "${username}" already exists.`);
    }
    const { salt, hash } = hashPassword(password);
    const rec: UserRecord = {
      id: crypto.randomUUID(),
      username,
      displayName,
      role,
      enabled: true,
      passwordSalt: salt,
      passwordHash: hash,
      createdAt: new Date().toISOString(),
      lastLoginAt: null,
    };
    this.users.set(rec.id, rec);
    this.saveToDisk();
    return rec;
  }

  /**
   * First-time setup endpoint: creates the initial admin user ONLY when zero users exist.
   */
  public setupInitialAdmin(
    rawUsername: unknown,
    rawPassword: unknown,
    rawDisplayName?: unknown,
  ): { user: UserPublic; session: SessionInfo } {
    if (!this.needsSetup()) {
      throw new AuthError(403, 'SETUP_ALREADY_COMPLETED', 'Initial admin setup has already completed.');
    }
    const username = sanitizeUsername(rawUsername);
    const password = validatePassword(rawPassword);
    const displayName = sanitizeDisplayName(rawDisplayName, username);
    const rec = this.createUserInternal(username, displayName, password, 'admin');
    rec.lastLoginAt = new Date().toISOString();
    this.saveToDisk();
    const session = this.createSession(rec.id);
    return { user: toPublicUser(rec), session };
  }

  private checkRateLimit(clientKey: string, nowMs: number): void {
    const entry = this.loginFailures.get(clientKey);
    if (!entry) return;
    entry.failures = entry.failures.filter((ts) => nowMs - ts < this.rateLimitWindowMs);
    if (entry.failures.length === 0) {
      this.loginFailures.delete(clientKey);
      return;
    }
    if (entry.failures.length >= this.maxLoginFailures) {
      throw new AuthError(
        429,
        'RATE_LIMITED',
        'Too many failed login attempts. Please wait a few minutes and try again.',
      );
    }
  }

  private recordLoginFailure(clientKey: string, nowMs: number): void {
    const entry = this.loginFailures.get(clientKey) ?? { failures: [] };
    entry.failures = entry.failures.filter((ts) => nowMs - ts < this.rateLimitWindowMs);
    entry.failures.push(nowMs);
    this.loginFailures.set(clientKey, entry);
  }

  public login(
    rawUsername: unknown,
    rawPassword: unknown,
    clientKey = 'local',
  ): { user: UserPublic; session: SessionInfo } {
    const nowMs = Date.now();
    this.checkRateLimit(clientKey, nowMs);

    if (typeof rawUsername !== 'string' || typeof rawPassword !== 'string') {
      this.recordLoginFailure(clientKey, nowMs);
      throw new AuthError(400, 'INVALID_CREDENTIALS', 'Username and password are required.');
    }

    const username = rawUsername.trim().toLowerCase();
    const user = this.findByUsername(username);
    if (!user || !verifyPassword(rawPassword, user.passwordSalt, user.passwordHash)) {
      this.recordLoginFailure(clientKey, nowMs);
      throw new AuthError(401, 'INVALID_CREDENTIALS', 'Invalid username or password.');
    }

    if (!user.enabled) {
      this.recordLoginFailure(clientKey, nowMs);
      throw new AuthError(403, 'ACCOUNT_DISABLED', 'This account has been disabled by an administrator.');
    }

    this.loginFailures.delete(clientKey);
    user.lastLoginAt = new Date(nowMs).toISOString();
    this.saveToDisk();

    const session = this.createSession(user.id, nowMs);
    return { user: toPublicUser(user), session };
  }

  public createSession(userId: string, nowMs = Date.now()): SessionInfo {
    const token = crypto.randomBytes(32).toString('hex');
    const info: SessionInfo = {
      token,
      userId,
      createdAtMs: nowMs,
      expiresAtMs: nowMs + SESSION_TTL_MS,
    };
    this.sessions.set(token, info);
    this.saveSessionsToDisk();
    return info;
  }

  public authenticateToken(token: string | null | undefined): UserPublic | null {
    if (!token || typeof token !== 'string') return null;
    const session = this.sessions.get(token);
    if (!session) return null;
    if (Date.now() >= session.expiresAtMs) {
      this.sessions.delete(token);
      this.saveSessionsToDisk();
      return null;
    }
    const user = this.users.get(session.userId);
    if (!user || !user.enabled) {
      this.sessions.delete(token);
      this.saveSessionsToDisk();
      return null;
    }
    return toPublicUser(user);
  }

  public revokeSession(token: string | null | undefined): void {
    if (token && this.sessions.delete(token)) {
      this.saveSessionsToDisk();
    }
  }

  public revokeAllUserSessions(userId: string): void {
    let changed = false;
    for (const [token, session] of this.sessions.entries()) {
      if (session.userId === userId) {
        this.sessions.delete(token);
        changed = true;
      }
    }
    if (changed) {
      this.saveSessionsToDisk();
    }
  }

  public changeOwnPassword(
    userId: string,
    rawCurrentPassword: unknown,
    rawNewPassword: unknown,
    keepToken?: string,
  ): void {
    const user = this.users.get(userId);
    if (!user) throw new AuthError(404, 'USER_NOT_FOUND', 'User not found.');
    if (
      typeof rawCurrentPassword !== 'string' ||
      !verifyPassword(rawCurrentPassword, user.passwordSalt, user.passwordHash)
    ) {
      throw new AuthError(401, 'INVALID_PASSWORD', 'Current password is incorrect.');
    }
    const newPassword = validatePassword(rawNewPassword);
    const { salt, hash } = hashPassword(newPassword);
    user.passwordSalt = salt;
    user.passwordHash = hash;
    this.saveToDisk();

    // Revoke other active sessions for this user
    let changed = false;
    for (const [token, session] of this.sessions.entries()) {
      if (session.userId === userId && token !== keepToken) {
        this.sessions.delete(token);
        changed = true;
      }
    }
    if (changed) {
      this.saveSessionsToDisk();
    }
  }

  // ---- Admin Operations ----

  public listUsers(): UserPublic[] {
    return Array.from(this.users.values())
      .map(toPublicUser)
      .sort((a, b) => a.username.localeCompare(b.username));
  }

  public createUserByAdmin(input: {
    username: unknown;
    displayName?: unknown;
    password: unknown;
    role?: unknown;
  }): UserPublic {
    const username = sanitizeUsername(input.username);
    const password = validatePassword(input.password);
    const displayName = sanitizeDisplayName(input.displayName, username);
    const role: UserRole = input.role === 'admin' ? 'admin' : 'player';
    const rec = this.createUserInternal(username, displayName, password, role);
    return toPublicUser(rec);
  }

  public updateUserByAdmin(
    userId: string,
    patch: {
      displayName?: unknown;
      role?: unknown;
      enabled?: unknown;
      password?: unknown;
    },
  ): UserPublic {
    const user = this.users.get(userId);
    if (!user) {
      throw new AuthError(404, 'USER_NOT_FOUND', 'User not found.');
    }

    const nextRole: UserRole =
      patch.role === 'admin' || patch.role === 'player' ? patch.role : user.role;
    const nextEnabled: boolean = typeof patch.enabled === 'boolean' ? patch.enabled : user.enabled;

    // Never allow demoting or disabling the last active admin
    if (user.role === 'admin' && user.enabled && (nextRole !== 'admin' || !nextEnabled)) {
      if (this.countEnabledAdmins(user.id) === 0) {
        throw new AuthError(
          400,
          'LAST_ADMIN_PROTECTED',
          'Cannot disable or demote the last active administrator.',
        );
      }
    }

    if (patch.displayName !== undefined) {
      user.displayName = sanitizeDisplayName(patch.displayName, user.username);
    }
    user.role = nextRole;
    user.enabled = nextEnabled;

    let shouldRevokeSessions = !nextEnabled;
    if (patch.password !== undefined && patch.password !== '') {
      const nextPassword = validatePassword(patch.password);
      const { salt, hash } = hashPassword(nextPassword);
      user.passwordSalt = salt;
      user.passwordHash = hash;
      shouldRevokeSessions = true;
    }

    this.saveToDisk();
    if (shouldRevokeSessions) {
      this.revokeAllUserSessions(user.id);
    }
    return toPublicUser(user);
  }

  public deleteUserByAdmin(userId: string, actingAdminId?: string): void {
    const user = this.users.get(userId);
    if (!user) {
      throw new AuthError(404, 'USER_NOT_FOUND', 'User not found.');
    }
    if (actingAdminId && actingAdminId === user.id) {
      throw new AuthError(400, 'SELF_DELETE_BLOCKED', 'You cannot delete your own active account.');
    }
    if (user.role === 'admin' && user.enabled && this.countEnabledAdmins(user.id) === 0) {
      throw new AuthError(
        400,
        'LAST_ADMIN_PROTECTED',
        'Cannot delete the last active administrator.',
      );
    }
    this.users.delete(userId);
    this.revokeAllUserSessions(userId);
    this.saveToDisk();
  }
}
