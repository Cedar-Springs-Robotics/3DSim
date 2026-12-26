import crypto from 'node:crypto';
import fs from 'node:fs';
import http, { type IncomingMessage, type ServerResponse } from 'node:http';
import path from 'node:path';
import type { Duplex } from 'node:stream';
import { WebSocket, WebSocketServer } from 'ws';
import { AuthError, SESSION_TTL_MS, UserStore } from './auth.js';
import type { LoginRateLimiter, RedisKvStore } from './lib/redis.js';
import { MAX_BOTS_PER_ALLIANCE, RoomError, RoomManager } from './rooms.js';
import { ProfileError, UserProfileStore } from './userProfiles.js';
import type {
  ClientToServerMessage,
  MedalTier,
  ServerToClientMessage,
  TrainingPBRecord,
  UserPreferences,
  UserPublic,
  UserRole,
} from './types.js';

export const SESSION_COOKIE_NAME = 'frc_sim_session';
const MAX_JSON_BODY_BYTES = 32 * 1024;
const MAX_WS_PAYLOAD_BYTES = 64 * 1024;
const TICK_INTERVAL_MS = 40; // 25 Hz room state broadcast

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.wasm': 'application/wasm',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.glb': 'model/gltf-binary',
  '.gltf': 'model/gltf+json',
  '.map': 'application/json; charset=utf-8',
};

export interface SimServerOptions {
  host?: string;
  port?: number;
  dataDir: string;
  staticDir?: string;
  authEnabled?: boolean;
  adminUsername?: string;
  adminPassword?: string;
  nt4UpstreamUrl?: string;
  corsAllowedOrigins?: string[];
  defaultSessionMode?: 'solo' | 'multiplayer' | 'nt4';
  tickIntervalMs?: number;
  redis?: RedisKvStore | null;
  redisKeyPrefix?: string;
  loginRateLimiter?: LoginRateLimiter | null;
}

interface ConnectedWsClient {
  clientId: string;
  socket: WebSocket;
  user: {
    id: string;
    username: string;
    displayName: string;
    role: UserRole;
  };
  authToken: string | null;
}

function decodeUriSegment(raw: string): string {
  try {
    return decodeURIComponent(raw);
  } catch {
    throw new AuthError(400, 'INVALID_PATH', 'Malformed URL parameter.');
  }
}

function parseCookies(header: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!header) return out;
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key) {
      try {
        out[key] = decodeURIComponent(val);
      } catch {
        out[key] = val;
      }
    }
  }
  return out;
}

function isHttpsRequest(req: IncomingMessage): boolean {
  const proto = req.headers['x-forwarded-proto'];
  if (typeof proto === 'string' && proto.split(',')[0].trim().toLowerCase() === 'https') {
    return true;
  }
  return Boolean((req.socket as { encrypted?: boolean }).encrypted);
}

function getClientIp(req: IncomingMessage): string {
  const forwarded = req.headers['x-forwarded-for'];
  if (typeof forwarded === 'string' && forwarded.trim().length > 0) {
    return forwarded.split(',')[0].trim();
  }
  return req.socket.remoteAddress || 'unknown';
}

function extractAuthToken(req: IncomingMessage, url: URL): string | null {
  const authHeader = req.headers.authorization;
  if (typeof authHeader === 'string' && authHeader.toLowerCase().startsWith('bearer ')) {
    const token = authHeader.slice(7).trim();
    if (token) return token;
  }
  const cookies = parseCookies(req.headers.cookie);
  if (cookies[SESSION_COOKIE_NAME]) {
    return cookies[SESSION_COOKIE_NAME];
  }
  const queryToken = url.searchParams.get('token');
  if (queryToken && queryToken.trim().length > 0) {
    return queryToken.trim();
  }
  return null;
}

async function readJsonBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > MAX_JSON_BODY_BYTES) {
        reject(new AuthError(413, 'BODY_TOO_LARGE', 'Request body exceeds size limit.'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8').trim();
      if (!raw) {
        resolve({});
        return;
      }
      try {
        const parsed = JSON.parse(raw);
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          reject(new AuthError(400, 'INVALID_JSON', 'Expected a JSON object body.'));
          return;
        }
        resolve(parsed as Record<string, unknown>);
      } catch {
        reject(new AuthError(400, 'INVALID_JSON', 'Malformed JSON body.'));
      }
    });
    req.on('error', (err) => reject(err));
  });
}

export class SimServer {
  public readonly auth: UserStore;
  public readonly userProfiles: UserProfileStore;
  public readonly rooms: RoomManager;
  public readonly httpServer: http.Server;
  public readonly storageBackend: 'upstash-redis+disk' | 'disk';
  private readonly wss: WebSocketServer;
  private readonly nt4ProxyWss: WebSocketServer;
  private readonly loginRateLimiter: LoginRateLimiter | null;
  private readonly host: string;
  private readonly port: number;
  private readonly authEnabled: boolean;
  private readonly staticDir: string | null;
  private readonly nt4UpstreamUrl: string | null;
  private readonly corsAllowedOrigins: Set<string>;
  private readonly defaultSessionMode: 'solo' | 'multiplayer' | 'nt4';
  private readonly tickIntervalMs: number;

  private clients = new Map<string, ConnectedWsClient>(); // key = clientId
  private tickTimer: ReturnType<typeof setInterval> | null = null;
  private lastTickMs = Date.now();
  private guestSeq = 0;

  constructor(options: SimServerOptions) {
    this.host = options.host ?? '127.0.0.1';
    this.port = options.port ?? 8080;
    this.authEnabled = options.authEnabled !== false;
    this.staticDir = options.staticDir ? path.resolve(options.staticDir) : null;
    this.nt4UpstreamUrl = options.nt4UpstreamUrl?.trim() || null;
    this.corsAllowedOrigins = new Set(
      (options.corsAllowedOrigins ?? [])
        .map((o) => o.trim().replace(/\/+$/, ''))
        .filter(Boolean),
    );
    this.defaultSessionMode = options.defaultSessionMode ?? 'solo';
    this.tickIntervalMs = options.tickIntervalMs ?? TICK_INTERVAL_MS;

    this.auth = new UserStore({
      dataDir: options.dataDir,
      adminUsername: options.adminUsername,
      adminPassword: options.adminPassword,
      redis: options.redis ?? null,
      keyPrefix: options.redisKeyPrefix,
    });
    this.userProfiles = new UserProfileStore({
      dataDir: options.dataDir,
      redis: options.redis ?? null,
      keyPrefix: options.redisKeyPrefix,
    });
    this.storageBackend = this.auth.isRemoteStorageEnabled() ? 'upstash-redis+disk' : 'disk';
    this.loginRateLimiter = options.loginRateLimiter ?? null;
    this.rooms = new RoomManager();

    this.httpServer = http.createServer((req, res) => {
      void this.handleHttpRequest(req, res);
    });

    this.wss = new WebSocketServer({
      noServer: true,
      maxPayload: MAX_WS_PAYLOAD_BYTES,
    });

    this.nt4ProxyWss = new WebSocketServer({
      noServer: true,
      handleProtocols: (offered) => {
        for (const p of offered) return p;
        return false;
      },
    });

    this.httpServer.on('upgrade', (req, socket, head) => {
      this.handleUpgrade(req, socket, head);
    });
  }

  public async start(): Promise<{ host: string; port: number }> {
    await Promise.all([this.auth.hydrateFromRedis(), this.userProfiles.hydrateFromRedis()]);

    await new Promise<void>((resolve, reject) => {
      this.httpServer.once('error', reject);
      this.httpServer.listen(this.port, this.host, () => {
        this.httpServer.off('error', reject);
        resolve();
      });
    });

    this.lastTickMs = Date.now();
    this.tickTimer = setInterval(() => {
      const now = Date.now();
      const dtSec = (now - this.lastTickMs) / 1000;
      this.lastTickMs = now;
      this.tickRooms(dtSec);
    }, this.tickIntervalMs);

    const addr = this.httpServer.address();
    const boundPort = typeof addr === 'object' && addr ? addr.port : this.port;
    return { host: this.host, port: boundPort };
  }

  public async close(): Promise<void> {
    if (this.tickTimer) {
      clearInterval(this.tickTimer);
      this.tickTimer = null;
    }
    for (const client of this.clients.values()) {
      try {
        client.socket.close(1001, 'Server shutting down');
      } catch {
        // ignore close error
      }
    }
    this.clients.clear();
    await new Promise<void>((resolve) => {
      this.wss.close(() => resolve());
    });
    await new Promise<void>((resolve) => {
      this.nt4ProxyWss.close(() => resolve());
    });
    await new Promise<void>((resolve) => {
      this.httpServer.close(() => resolve());
    });
    await Promise.all([this.auth.flushRemoteWrites(), this.userProfiles.flushRemoteWrites()]);
  }

  private setSecurityHeaders(res: ServerResponse, req: IncomingMessage, isApi: boolean): void {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'SAMEORIGIN');
    res.setHeader('Referrer-Policy', 'no-referrer');
    if (isApi) {
      res.setHeader('Cache-Control', 'no-store');
    }

    const origin = req.headers.origin;
    if (origin && (this.corsAllowedOrigins.has('*') || this.corsAllowedOrigins.has(origin))) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Credentials', 'true');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
    }
  }

  private sendJson(res: ServerResponse, req: IncomingMessage, status: number, body: unknown): void {
    this.setSecurityHeaders(res, req, true);
    res.statusCode = status;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(JSON.stringify(body));
  }

  private setSessionCookie(res: ServerResponse, req: IncomingMessage, token: string): void {
    const maxAgeSec = Math.floor(SESSION_TTL_MS / 1000);
    const secure = isHttpsRequest(req) ? '; Secure' : '';
    res.setHeader(
      'Set-Cookie',
      `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAgeSec}${secure}`,
    );
  }

  private clearSessionCookie(res: ServerResponse, req: IncomingMessage): void {
    const secure = isHttpsRequest(req) ? '; Secure' : '';
    res.setHeader(
      'Set-Cookie',
      `${SESSION_COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secure}`,
    );
  }

  private authenticateRequest(req: IncomingMessage, url: URL): { user: UserPublic | null; token: string | null } {
    const token = extractAuthToken(req, url);
    if (!token) return { user: null, token: null };
    return { user: this.auth.authenticateToken(token), token };
  }

  private requireAuth(req: IncomingMessage, url: URL): { user: UserPublic; token: string | null } {
    const { user, token } = this.authenticateRequest(req, url);
    if (!user) {
      throw new AuthError(401, 'UNAUTHORIZED', 'Authentication required.');
    }
    return { user, token };
  }

  private requireAdmin(req: IncomingMessage, url: URL): { user: UserPublic; token: string | null } {
    const result = this.requireAuth(req, url);
    if (result.user.role !== 'admin') {
      throw new AuthError(403, 'FORBIDDEN', 'Administrator access required.');
    }
    return result;
  }

  private resolveProfileUserId(req: IncomingMessage, url: URL): string {
    const { user } = this.authenticateRequest(req, url);
    if (this.authEnabled) {
      if (!user) {
        throw new AuthError(401, 'AUTH_REQUIRED', 'Authentication required.');
      }
      return user.id;
    }
    return user?.id ?? 'guest';
  }

  private disconnectSessionsForUser(
    userId: string,
    reason: string,
    closeCode = 4003,
    keepToken?: string | null,
  ): void {
    for (const [clientId, client] of this.clients.entries()) {
      if (client.user.id !== userId) continue;
      if (keepToken && client.authToken === keepToken) continue;
      this.sendWs(client.socket, { type: 'room_left', reason });
      try {
        client.socket.close(closeCode, reason);
      } catch {
        // ignore close error
      }
      this.handleWsDisconnect(clientId);
    }
  }

  private async handleHttpRequest(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const method = (req.method || 'GET').toUpperCase();
    const url = new URL(req.url || '/', `http://${req.headers.host || '127.0.0.1'}`);
    const pathname = url.pathname;

    if (method === 'OPTIONS') {
      this.setSecurityHeaders(res, req, true);
      res.statusCode = 204;
      res.end();
      return;
    }

    if (pathname === '/healthz') {
      this.setSecurityHeaders(res, req, true);
      res.statusCode = 200;
      res.setHeader('Content-Type', 'text/plain; charset=utf-8');
      res.end('ok\n');
      return;
    }

    if (pathname.startsWith('/api/')) {
      try {
        await this.handleApiRoute(method, pathname, url, req, res);
      } catch (err) {
        if (err instanceof AuthError || err instanceof ProfileError) {
          this.sendJson(res, req, err.status, { error: err.message, code: err.code });
        } else if (err instanceof RoomError) {
          this.sendJson(res, req, 400, { error: err.message, code: err.code });
        } else {
          console.error('[sim_server] API error:', err);
          this.sendJson(res, req, 500, { error: 'Internal server error', code: 'INTERNAL_ERROR' });
        }
      }
      return;
    }

    this.serveStaticFile(pathname, req, res);
  }

  private async handleApiRoute(
    method: string,
    pathname: string,
    url: URL,
    req: IncomingMessage,
    res: ServerResponse,
  ): Promise<void> {
    // ---- Auth Endpoints ----
    if (method === 'GET' && pathname === '/api/auth/status') {
      const { user } = this.authenticateRequest(req, url);
      this.sendJson(res, req, 200, {
        authEnabled: this.authEnabled,
        needsSetup: this.authEnabled && this.auth.needsSetup(),
        user,
        defaultSessionMode: this.defaultSessionMode,
        maxPerSide: MAX_BOTS_PER_ALLIANCE,
      });
      return;
    }

    if (method === 'POST' && pathname === '/api/auth/setup') {
      if (!this.authEnabled) {
        throw new AuthError(400, 'AUTH_DISABLED', 'Authentication is disabled on this server.');
      }
      const body = await readJsonBody(req);
      const { user, session } = this.auth.setupInitialAdmin(
        body.username,
        body.password,
        body.displayName,
      );
      this.setSessionCookie(res, req, session.token);
      this.sendJson(res, req, 201, { user, token: session.token });
      return;
    }

    if (method === 'POST' && pathname === '/api/auth/login') {
      if (!this.authEnabled) {
        throw new AuthError(400, 'AUTH_DISABLED', 'Authentication is disabled on this server.');
      }
      if (this.auth.needsSetup()) {
        throw new AuthError(409, 'SETUP_REQUIRED', 'Create the initial administrator account first.');
      }
      const clientIp = getClientIp(req);
      if (this.loginRateLimiter) {
        let allowed = true;
        try {
          const limitResult = await this.loginRateLimiter.limit(clientIp);
          allowed = limitResult.success;
        } catch (err) {
          console.error(
            '[sim_server] Distributed login rate-limit check failed; falling back to local limiter:',
            err,
          );
        }
        if (!allowed) {
          throw new AuthError(
            429,
            'RATE_LIMITED',
            'Too many login attempts. Please wait a few minutes and try again.',
          );
        }
      }
      const body = await readJsonBody(req);
      const { user, session } = this.auth.login(body.username, body.password, clientIp);
      this.setSessionCookie(res, req, session.token);
      this.sendJson(res, req, 200, { user, token: session.token });
      return;
    }

    if (method === 'POST' && pathname === '/api/auth/logout') {
      const token = extractAuthToken(req, url);
      this.auth.revokeSession(token);
      this.clearSessionCookie(res, req);
      this.sendJson(res, req, 200, { ok: true });
      return;
    }

    if (method === 'POST' && pathname === '/api/auth/password') {
      const { user, token } = this.requireAuth(req, url);
      const body = await readJsonBody(req);
      this.auth.changeOwnPassword(user.id, body.currentPassword, body.newPassword, token ?? undefined);
      this.disconnectSessionsForUser(user.id, 'Password changed — please sign in again.', 4001, token);
      this.sendJson(res, req, 200, { ok: true });
      return;
    }

    // ---- User Profile & Training Leaderboard Endpoints ----
    if (method === 'GET' && pathname === '/api/profile') {
      const userId = this.resolveProfileUserId(req, url);
      this.sendJson(res, req, 200, { profile: this.userProfiles.getProfile(userId) });
      return;
    }

    if (method === 'PUT' && pathname === '/api/profile/preferences') {
      const userId = this.resolveProfileUserId(req, url);
      const body = await readJsonBody(req);
      const rawPrefs =
        body.preferences && typeof body.preferences === 'object' && !Array.isArray(body.preferences)
          ? (body.preferences as Partial<UserPreferences>)
          : (body as Partial<UserPreferences>);
      const profile = this.userProfiles.updatePreferences(userId, rawPrefs);
      this.sendJson(res, req, 200, { profile });
      return;
    }

    if (method === 'POST' && pathname === '/api/profile/training') {
      const userId = this.resolveProfileUserId(req, url);
      const body = await readJsonBody(req);
      if (
        body.trainingPBs &&
        typeof body.trainingPBs === 'object' &&
        !Array.isArray(body.trainingPBs)
      ) {
        const profile = this.userProfiles.mergeTrainingPBs(
          userId,
          body.trainingPBs as Record<string, Partial<TrainingPBRecord>>,
        );
        this.sendJson(res, req, 200, { profile });
        return;
      }
      const profile = this.userProfiles.recordTrainingPB(userId, {
        scenarioId: body.scenarioId as string,
        bestTimeSec: body.bestTimeSec as number,
        medal: body.medal as MedalTier,
        attempts: body.attempts as number | undefined,
        updatedAt: body.updatedAt as string | undefined,
      });
      this.sendJson(res, req, 200, { profile });
      return;
    }

    if (method === 'DELETE' && pathname === '/api/profile/training') {
      const userId = this.resolveProfileUserId(req, url);
      const profile = this.userProfiles.clearTrainingPBs(userId);
      this.sendJson(res, req, 200, { profile });
      return;
    }

    if (method === 'GET' && pathname === '/api/leaderboard') {
      if (this.authEnabled) {
        this.resolveProfileUserId(req, url);
      }
      const board = this.userProfiles.buildLeaderboard(this.auth.listUsers());
      this.sendJson(res, req, 200, board);
      return;
    }

    // ---- Public/Authenticated Rooms Listing ----
    if (method === 'GET' && pathname === '/api/rooms') {
      if (this.authEnabled) {
        this.requireAuth(req, url);
      }
      this.sendJson(res, req, 200, {
        maxPerSide: MAX_BOTS_PER_ALLIANCE,
        rooms: this.rooms.listRooms(),
      });
      return;
    }

    // ---- Admin Endpoints ----
    if (pathname === '/api/admin/users' && method === 'GET') {
      this.requireAdmin(req, url);
      this.sendJson(res, req, 200, { users: this.auth.listUsers() });
      return;
    }

    if (pathname === '/api/admin/users' && method === 'POST') {
      this.requireAdmin(req, url);
      const body = await readJsonBody(req);
      const created = this.auth.createUserByAdmin({
        username: body.username,
        displayName: body.displayName,
        password: body.password,
        role: body.role,
      });
      this.sendJson(res, req, 201, { user: created });
      return;
    }

    const userMatch = /^\/api\/admin\/users\/([^/]+)$/.exec(pathname);
    if (userMatch) {
      const targetUserId = decodeUriSegment(userMatch[1]);
      if (method === 'PATCH') {
        this.requireAdmin(req, url);
        const body = await readJsonBody(req);
        const passwordChanged = typeof body.password === 'string' && body.password.length > 0;
        const updated = this.auth.updateUserByAdmin(targetUserId, {
          displayName: body.displayName,
          role: body.role,
          enabled: body.enabled,
          password: body.password,
        });
        if (!updated.enabled) {
          this.disconnectSessionsForUser(targetUserId, 'Account disabled by administrator', 4003);
        } else if (passwordChanged) {
          this.disconnectSessionsForUser(targetUserId, 'Password reset by administrator', 4003);
        }
        this.sendJson(res, req, 200, { user: updated });
        return;
      }
      if (method === 'DELETE') {
        const { user: adminUser } = this.requireAdmin(req, url);
        this.auth.deleteUserByAdmin(targetUserId, adminUser.id);
        this.userProfiles.deleteUser(targetUserId);
        this.disconnectSessionsForUser(targetUserId, 'Account removed by administrator', 4003);
        this.sendJson(res, req, 200, { ok: true });
        return;
      }
    }

    if (pathname === '/api/admin/progress' && method === 'GET') {
      this.requireAdmin(req, url);
      const drivers = this.userProfiles.buildAdminProgress(this.auth.listUsers());
      this.sendJson(res, req, 200, { drivers });
      return;
    }

    if (pathname === '/api/admin/rooms' && method === 'GET') {
      this.requireAdmin(req, url);
      this.sendJson(res, req, 200, {
        connectedClients: this.clients.size,
        maxPerSide: MAX_BOTS_PER_ALLIANCE,
        rooms: this.rooms.listRooms(),
      });
      return;
    }

    const roomMatch = /^\/api\/admin\/rooms\/([^/]+)$/.exec(pathname);
    if (roomMatch && method === 'DELETE') {
      this.requireAdmin(req, url);
      const code = decodeUriSegment(roomMatch[1]);
      const closed = this.rooms.closeRoom(code);
      if (!closed) {
        this.sendJson(res, req, 404, { error: 'Room not found.', code: 'ROOM_NOT_FOUND' });
        return;
      }
      for (const pid of closed.removedPlayerIds) {
        const client = this.clients.get(pid);
        if (client) {
          this.sendWs(client.socket, {
            type: 'room_left',
            reason: 'Room was closed by an administrator.',
          });
        }
      }
      this.broadcastRoomList();
      this.sendJson(res, req, 200, { ok: true, code: closed.code });
      return;
    }

    this.sendJson(res, req, 404, { error: 'API route not found.', code: 'NOT_FOUND' });
  }

  private serveStaticFile(pathname: string, req: IncomingMessage, res: ServerResponse): void {
    if (!this.staticDir || !fs.existsSync(this.staticDir)) {
      this.setSecurityHeaders(res, req, false);
      res.statusCode = 404;
      res.setHeader('Content-Type', 'text/plain; charset=utf-8');
      res.end('Frontend assets not built. Build web_sim or set STATIC_DIR.\n');
      return;
    }

    const safeRel = pathname === '/' || pathname === '/admin' ? 'index.html' : pathname.replace(/^\/+/, '');
    let candidate = path.resolve(this.staticDir, safeRel);
    const staticPrefix = this.staticDir.endsWith(path.sep)
      ? this.staticDir
      : `${this.staticDir}${path.sep}`;
    if (candidate !== this.staticDir && !candidate.startsWith(staticPrefix)) {
      res.statusCode = 403;
      res.end('Forbidden');
      return;
    }

    const exists = fs.existsSync(candidate);
    const isDir = exists && fs.statSync(candidate).isDirectory();
    if (!exists || isDir) {
      // Return 404 for missing static assets (e.g. .js, .css, .glb, .wasm, .ico);
      // only SPA-fallback extensionless navigation routes (like /admin) to index.html.
      const requestedExt = path.extname(safeRel);
      if (requestedExt && !isDir) {
        this.setSecurityHeaders(res, req, false);
        res.statusCode = 404;
        res.setHeader('Content-Type', 'text/plain; charset=utf-8');
        res.end('Not found');
        return;
      }
      candidate = path.join(this.staticDir, 'index.html');
    }
    if (!fs.existsSync(candidate)) {
      res.statusCode = 404;
      res.end('Not found');
      return;
    }

    const ext = path.extname(candidate).toLowerCase();
    const mime = MIME_TYPES[ext] || 'application/octet-stream';
    this.setSecurityHeaders(res, req, false);
    res.setHeader('Content-Type', mime);

    if (ext === '.html') {
      res.setHeader('Cache-Control', 'no-cache');
      const html = fs.readFileSync(candidate, 'utf8');
      const bootstrapConfig = JSON.stringify({
        enabled: true,
        authEnabled: this.authEnabled,
        defaultSessionMode: this.defaultSessionMode,
        maxPerSide: MAX_BOTS_PER_ALLIANCE,
      });
      const injection = `<script>window.__FRC_SIM_SERVER__=${bootstrapConfig};</script>`;
      const rendered = html.includes('</head>')
        ? html.replace('</head>', `${injection}</head>`)
        : `${injection}${html}`;
      res.statusCode = 200;
      res.end(rendered);
      return;
    }

    if (/\.(js|css|wasm|glb|gltf|png|svg)$/.test(ext)) {
      res.setHeader('Cache-Control', 'public, max-age=604800, immutable');
    }
    res.statusCode = 200;
    fs.createReadStream(candidate).pipe(res);
  }

  private handleUpgrade(req: IncomingMessage, socket: Duplex, head: Buffer): void {
    const url = new URL(req.url || '/', `http://${req.headers.host || '127.0.0.1'}`);
    const pathname = url.pathname;

    if (pathname === '/ws/multiplayer') {
      let wsUser: ConnectedWsClient['user'];
      let authToken: string | null = null;

      if (this.authEnabled) {
        const result = this.authenticateRequest(req, url);
        if (!result.user) {
          socket.write('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n');
          socket.destroy();
          return;
        }
        wsUser = {
          id: result.user.id,
          username: result.user.username,
          displayName: result.user.displayName,
          role: result.user.role,
        };
        authToken = result.token;
      } else {
        this.guestSeq += 1;
        const rawGuest = url.searchParams.get('name')?.trim().slice(0, 24);
        const guestName = rawGuest && rawGuest.length > 0 ? rawGuest : `Driver ${this.guestSeq}`;
        wsUser = {
          id: `guest-${this.guestSeq}-${crypto.randomBytes(3).toString('hex')}`,
          username: `guest${this.guestSeq}`,
          displayName: guestName,
          role: 'player',
        };
      }

      this.wss.handleUpgrade(req, socket, head, (ws) => {
        this.onMultiplayerConnection(ws, wsUser, authToken);
      });
      return;
    }

    // Optional transparent NT4 WebSocket proxy (preserves single-port container parity with nginx)
    if (pathname.startsWith('/nt/') && this.nt4UpstreamUrl) {
      if (this.authEnabled) {
        const result = this.authenticateRequest(req, url);
        if (!result.user) {
          socket.write('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n');
          socket.destroy();
          return;
        }
      }
      this.proxyNt4Upgrade(req, socket, head, pathname + url.search);
      return;
    }

    socket.write('HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n');
    socket.destroy();
  }

  private proxyNt4Upgrade(
    req: IncomingMessage,
    socket: Duplex,
    head: Buffer,
    pathWithQuery: string,
  ): void {
    if (!this.nt4UpstreamUrl) {
      socket.destroy();
      return;
    }
    const base = this.nt4UpstreamUrl.replace(/\/+$/, '');
    // Strip any auth ?token= query param before forwarding to WPILib NT4 upstream
    const cleanTargetUrl = new URL(pathWithQuery, 'http://127.0.0.1');
    cleanTargetUrl.searchParams.delete('token');
    const upstreamTarget = `${base}${cleanTargetUrl.pathname}${cleanTargetUrl.search}`;
    const rawProtocols = req.headers['sec-websocket-protocol'];
    const protocols =
      typeof rawProtocols === 'string'
        ? rawProtocols
            .split(',')
            .map((p) => p.trim())
            .filter(Boolean)
        : [];

    this.nt4ProxyWss.handleUpgrade(req, socket, head, (clientWs) => {
      const upstreamWs = new WebSocket(upstreamTarget, protocols);
      const pendingFromClient: Array<{ data: Buffer | string; isBinary: boolean }> = [];

      upstreamWs.on('open', () => {
        for (const item of pendingFromClient) {
          if (upstreamWs.readyState === WebSocket.OPEN) {
            upstreamWs.send(item.data, { binary: item.isBinary });
          }
        }
        pendingFromClient.length = 0;
      });

      clientWs.on('message', (data, isBinary) => {
        const payload = isBinary ? (data as Buffer) : data.toString();
        if (upstreamWs.readyState === WebSocket.OPEN) {
          upstreamWs.send(payload, { binary: isBinary });
        } else if (upstreamWs.readyState === WebSocket.CONNECTING) {
          pendingFromClient.push({ data: payload, isBinary });
        }
      });

      upstreamWs.on('message', (data, isBinary) => {
        if (clientWs.readyState === WebSocket.OPEN) {
          clientWs.send(isBinary ? (data as Buffer) : data.toString(), { binary: isBinary });
        }
      });

      const closeBoth = () => {
        if (clientWs.readyState === WebSocket.OPEN || clientWs.readyState === WebSocket.CONNECTING) {
          clientWs.close();
        }
        if (upstreamWs.readyState === WebSocket.OPEN || upstreamWs.readyState === WebSocket.CONNECTING) {
          upstreamWs.close();
        }
      };

      clientWs.on('close', closeBoth);
      clientWs.on('error', closeBoth);
      upstreamWs.on('close', closeBoth);
      upstreamWs.on('error', closeBoth);
    });
  }

  private onMultiplayerConnection(
    socket: WebSocket,
    user: ConnectedWsClient['user'],
    authToken: string | null,
  ): void {
    const clientId = crypto.randomUUID();
    const client: ConnectedWsClient = {
      clientId,
      socket,
      user,
      authToken,
    };
    this.clients.set(clientId, client);

    this.sendWs(socket, {
      type: 'welcome',
      clientId,
      user,
      maxPerSide: MAX_BOTS_PER_ALLIANCE,
    });
    this.sendWs(socket, {
      type: 'room_list',
      rooms: this.rooms.listRooms(),
    });

    socket.on('message', (raw) => {
      if (this.authEnabled && client.authToken && !this.auth.authenticateToken(client.authToken)) {
        this.sendWs(socket, {
          type: 'error',
          code: 'SESSION_EXPIRED',
          message: 'Session expired. Please sign in again.',
        });
        socket.close(4001, 'Session expired');
        return;
      }

      let msg: ClientToServerMessage;
      try {
        const text = typeof raw === 'string' ? raw : raw.toString('utf8');
        msg = JSON.parse(text) as ClientToServerMessage;
      } catch {
        this.sendWs(socket, { type: 'error', code: 'BAD_JSON', message: 'Invalid message format.' });
        return;
      }
      if (!msg || typeof msg !== 'object' || typeof msg.type !== 'string') return;
      this.handleWsMessage(client, msg);
    });

    socket.on('close', () => {
      this.handleWsDisconnect(clientId);
    });

    socket.on('error', () => {
      this.handleWsDisconnect(clientId);
    });
  }

  private handleWsDisconnect(clientId: string): void {
    if (!this.clients.has(clientId)) return;
    this.clients.delete(clientId);
    const left = this.rooms.leaveRoom(clientId);
    if (left) {
      if (left.snapshot) {
        this.broadcastToRoom(left.roomCode, { type: 'room_state', snapshot: left.snapshot });
      }
      this.broadcastRoomList();
    }
  }

  private handleWsMessage(client: ConnectedWsClient, msg: ClientToServerMessage): void {
    try {
      switch (msg.type) {
        case 'ping':
          this.sendWs(client.socket, {
            type: 'pong',
            clientTimeMs: msg.clientTimeMs,
            serverTimeMs: Date.now(),
          });
          return;

        case 'list_rooms':
          this.sendWs(client.socket, { type: 'room_list', rooms: this.rooms.listRooms() });
          return;

        case 'create_room': {
          const outcome = this.rooms.createRoom(
            {
              id: client.clientId,
              username: client.user.username,
              displayName: client.user.displayName,
            },
            msg.name,
            msg.preferredSide ?? 'blue',
          );
          this.sendWs(client.socket, {
            type: 'room_joined',
            yourId: client.clientId,
            snapshot: outcome.snapshot,
          });
          this.dispatchRoomOutcome(outcome, client.clientId);
          this.broadcastRoomList();
          return;
        }

        case 'join_room': {
          const outcome = this.rooms.joinRoom(
            {
              id: client.clientId,
              username: client.user.username,
              displayName: client.user.displayName,
            },
            msg.code,
            msg.preferredSide ?? 'auto',
          );
          this.sendWs(client.socket, {
            type: 'room_joined',
            yourId: client.clientId,
            snapshot: outcome.snapshot,
          });
          this.dispatchRoomOutcome(outcome, client.clientId);
          this.broadcastRoomList();
          return;
        }

        case 'switch_side': {
          const outcome = this.rooms.switchSide(client.clientId, msg.side);
          this.dispatchRoomOutcome(outcome);
          this.broadcastRoomList();
          return;
        }

        case 'leave_room': {
          const left = this.rooms.leaveRoom(client.clientId);
          this.sendWs(client.socket, { type: 'room_left' });
          if (left?.snapshot) {
            this.broadcastToRoom(left.roomCode, { type: 'room_state', snapshot: left.snapshot });
          }
          this.broadcastRoomList();
          return;
        }

        case 'pose': {
          this.rooms.updatePose(client.clientId, msg);
          return;
        }

        case 'piece_sync': {
          if (Array.isArray(msg.pieces)) {
            this.rooms.syncPieces(client.clientId, msg.pieces);
          }
          return;
        }

        case 'intake': {
          const outcome = this.rooms.handleIntake(client.clientId);
          this.dispatchRoomOutcome(outcome);
          return;
        }

        case 'preload': {
          const outcome = this.rooms.handlePreload(client.clientId);
          this.dispatchRoomOutcome(outcome);
          return;
        }

        case 'shoot_speaker': {
          const outcome = this.rooms.handleShootSpeaker(client.clientId);
          this.dispatchRoomOutcome(outcome);
          return;
        }

        case 'score_amp': {
          const outcome = this.rooms.handleScoreAmp(client.clientId);
          this.dispatchRoomOutcome(outcome);
          return;
        }

        case 'match_command': {
          const outcome = this.rooms.handleMatchCommand(client.clientId, msg.command);
          this.dispatchRoomOutcome(outcome);
          this.broadcastRoomList();
          return;
        }
      }
    } catch (err) {
      if (err instanceof RoomError) {
        this.sendWs(client.socket, {
          type: 'error',
          code: err.code,
          message: err.message,
        });
      } else {
        console.error('[sim_server] WS handler error:', err);
        this.sendWs(client.socket, {
          type: 'error',
          code: 'SERVER_ERROR',
          message: 'Unexpected multiplayer server error.',
        });
      }
    }
  }

  private dispatchRoomOutcome(
    outcome: ReturnType<RoomManager['createRoom']>,
    skipStateForClientId?: string,
  ): void {
    if (outcome.leftPreviousRoom?.snapshot) {
      this.broadcastToRoom(outcome.leftPreviousRoom.roomCode, {
        type: 'room_state',
        snapshot: outcome.leftPreviousRoom.snapshot,
      });
    }
    const memberIds = this.rooms.getPlayerIdsInRoom(outcome.roomCode);
    for (const pid of memberIds) {
      const member = this.clients.get(pid);
      if (!member) continue;
      if (pid !== skipStateForClientId) {
        this.sendWs(member.socket, { type: 'room_state', snapshot: outcome.snapshot });
      }
      if (outcome.shotFx) {
        this.sendWs(member.socket, { type: 'shot_fx', shot: outcome.shotFx });
      }
      if (outcome.toast) {
        this.sendWs(member.socket, {
          type: 'toast',
          message: outcome.toast.message,
          level: outcome.toast.level,
        });
      }
    }
    if (outcome.teleports) {
      for (const tp of outcome.teleports) {
        const target = this.clients.get(tp.playerId);
        if (target) {
          this.sendWs(target.socket, {
            type: 'teleport',
            x: tp.x,
            y: tp.y,
            headingDeg: tp.headingDeg,
            hasGamePiece: tp.hasGamePiece,
          });
        }
      }
    }
  }

  private tickRooms(dtSec: number): void {
    const updates = this.rooms.tick(dtSec);
    for (const u of updates) {
      this.broadcastToRoom(u.code, { type: 'room_state', snapshot: u.snapshot });
      if (u.toast) {
        this.broadcastToRoom(u.code, { type: 'toast', message: u.toast, level: 'info' });
      }
    }
  }

  private broadcastToRoom(roomCode: string, payload: ServerToClientMessage): void {
    const memberIds = this.rooms.getPlayerIdsInRoom(roomCode);
    for (const pid of memberIds) {
      const client = this.clients.get(pid);
      if (client) this.sendWs(client.socket, payload);
    }
  }

  private broadcastRoomList(): void {
    const rooms = this.rooms.listRooms();
    for (const client of this.clients.values()) {
      this.sendWs(client.socket, { type: 'room_list', rooms });
    }
  }

  private sendWs(socket: WebSocket, msg: ServerToClientMessage): void {
    if (socket.readyState !== WebSocket.OPEN) return;
    try {
      socket.send(JSON.stringify(msg));
    } catch {
      // ignore send errors on closing sockets
    }
  }
}
