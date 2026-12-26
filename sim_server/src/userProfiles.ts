import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { RedisKvStore } from './lib/redis.js';
import type {
  ActionBinding,
  AdminDriverProgress,
  AllianceColor,
  BindableActionId,
  ControlBindings,
  DriveMode,
  GamepadCalibration,
  LeaderboardEntry,
  MedalTier,
  OverallLeaderboardEntry,
  SpeedProfile,
  TrainingPBRecord,
  UserPreferences,
  UserProfileData,
  UserPublic,
} from './types.js';

export const VALID_SCENARIO_IDS = [
  'figure8',
  'box-dock',
  'field-rel-spin',
  'cycle-rush',
  'defense-gauntlet',
  'blind-pov',
] as const;

export type ValidScenarioId = (typeof VALID_SCENARIO_IDS)[number];

const VALID_SCENARIO_SET = new Set<string>(VALID_SCENARIO_IDS);

export const VALID_BINDABLE_ACTIONS: readonly BindableActionId[] = [
  'intake',
  'shootSpeaker',
  'scoreAmp',
  'smartAction',
  'precisionSlow',
  'toggleMode',
  'cycleDriveMode',
  'toggleFieldRelative',
  'resetField',
  'restartDrill',
  'toggleTraining',
  'toggleMatch',
  'toggleBotConfig',
  'toggleMiniMap',
  'toggleMultiplayer',
  'cameraRobot',
  'cameraOverhead',
] as const;

const VALID_BINDABLE_ACTION_SET = new Set<string>(VALID_BINDABLE_ACTIONS);

const DEFAULT_CONTROL_BINDINGS: Record<BindableActionId, ActionBinding> = {
  intake: { key: 'KeyZ', gamepadButton: 0 },
  shootSpeaker: { key: 'KeyX', gamepadButton: 1 },
  scoreAmp: { key: 'KeyC', gamepadButton: 2 },
  smartAction: { key: 'Space', gamepadButton: 5 },
  precisionSlow: { key: 'ShiftLeft', gamepadButton: 4 },
  toggleFieldRelative: { key: 'KeyF', gamepadButton: 3 },
  cycleDriveMode: { key: 'KeyG', gamepadButton: 8 },
  toggleMode: { key: 'KeyP', gamepadButton: null },
  resetField: { key: 'Backspace', gamepadButton: 9 },
  restartDrill: { key: 'Enter', gamepadButton: 12 },
  cameraRobot: { key: 'KeyR', gamepadButton: 14 },
  cameraOverhead: { key: 'Digit0', gamepadButton: 15 },
  toggleTraining: { key: 'KeyT', gamepadButton: null },
  toggleMatch: { key: 'KeyM', gamepadButton: null },
  toggleBotConfig: { key: 'KeyB', gamepadButton: null },
  toggleMiniMap: { key: 'KeyN', gamepadButton: null },
  toggleMultiplayer: { key: 'KeyL', gamepadButton: null },
};

const DEFAULT_GAMEPAD_CALIBRATION: GamepadCalibration = {
  deadband: 0.08,
  expo: 1.0,
  invertX: false,
  invertY: false,
  invertRot: false,
};

const VALID_MEDALS = new Set<MedalTier>(['none', 'bronze', 'silver', 'gold']);
const MEDAL_RANK: Record<MedalTier, number> = {
  none: 0,
  bronze: 1,
  silver: 2,
  gold: 3,
};

const VALID_DRIVE_MODES = new Set<DriveMode>(['swerve-field', 'swerve-robot', 'arcade', 'tank']);
const VALID_SPEED_PROFILES = new Set<SpeedProfile>(['rookie', 'standard', 'turbo']);
const VALID_ALLIANCES = new Set<AllianceColor>(['blue', 'red']);
const KEY_CODE_REGEX = /^[A-Za-z0-9]{1,24}$/;
const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

const MIN_PB_TIME_SEC = 0.1;
const MAX_PB_TIME_SEC = 3600;
const MAX_ATTEMPTS = 1_000_000;

interface PersistedUserProfilesFile {
  version: 1;
  profiles: Record<string, UserProfileData>;
}

export interface UserProfileStoreOptions {
  dataDir: string;
  redis?: RedisKvStore | null;
  keyPrefix?: string;
}

export interface RecordTrainingPBInput {
  scenarioId: string;
  bestTimeSec: number;
  medal: MedalTier;
  attempts?: number;
  updatedAt?: string;
}

export class ProfileError extends Error {
  public readonly status: number;
  public readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

function roundTimeSec(t: number): number {
  return Math.round(t * 1000) / 1000;
}

function sanitizeTimeSec(raw: unknown): number | null {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return null;
  if (raw < MIN_PB_TIME_SEC || raw > MAX_PB_TIME_SEC) return null;
  return roundTimeSec(raw);
}

function sanitizeMedal(raw: unknown): MedalTier | null {
  if (typeof raw !== 'string') return null;
  return VALID_MEDALS.has(raw as MedalTier) ? (raw as MedalTier) : null;
}

function sanitizeAttempts(raw: unknown): number | null {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return null;
  const floored = Math.floor(raw);
  if (floored < 1) return null;
  return Math.min(MAX_ATTEMPTS, floored);
}

function sanitizeIsoTimestamp(raw: unknown, fallback: string): string {
  if (typeof raw !== 'string' || raw.trim().length === 0) return fallback;
  const parsed = Date.parse(raw);
  if (Number.isNaN(parsed)) return fallback;
  return new Date(parsed).toISOString();
}

function sanitizeGamepadCalibration(
  raw: unknown,
  base: GamepadCalibration = DEFAULT_GAMEPAD_CALIBRATION,
): GamepadCalibration | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const src = raw as Record<string, unknown>;
  const out: GamepadCalibration = { ...base };
  if (typeof src.deadband === 'number' && Number.isFinite(src.deadband)) {
    out.deadband = Math.max(0.02, Math.min(0.25, Math.round(src.deadband * 1000) / 1000));
  }
  if (typeof src.expo === 'number' && Number.isFinite(src.expo)) {
    out.expo = Math.max(1.0, Math.min(2.5, Math.round(src.expo * 1000) / 1000));
  }
  if (typeof src.invertX === 'boolean') out.invertX = src.invertX;
  if (typeof src.invertY === 'boolean') out.invertY = src.invertY;
  if (typeof src.invertRot === 'boolean') out.invertRot = src.invertRot;
  return out;
}

function sanitizeActionBinding(
  raw: unknown,
  existing?: ActionBinding,
): ActionBinding | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const src = raw as Record<string, unknown>;

  let keyValid = false;
  let nextKey: string | null = existing ? existing.key : null;
  if ('key' in src) {
    if (src.key === null) {
      nextKey = null;
      keyValid = true;
    } else if (typeof src.key === 'string' && KEY_CODE_REGEX.test(src.key)) {
      nextKey = src.key;
      keyValid = true;
    } else {
      // Invalid non-null key value -> sanitize out to null (never persist invalid key strings)
      nextKey = null;
    }
  }

  let btnValid = false;
  let nextBtn: number | null = existing ? existing.gamepadButton : null;
  if ('gamepadButton' in src) {
    if (src.gamepadButton === null) {
      nextBtn = null;
      btnValid = true;
    } else if (
      typeof src.gamepadButton === 'number' &&
      Number.isInteger(src.gamepadButton) &&
      src.gamepadButton >= 0 &&
      src.gamepadButton <= 31
    ) {
      nextBtn = src.gamepadButton;
      btnValid = true;
    } else {
      // Out-of-range or invalid gamepad button -> sanitize out to null
      nextBtn = null;
    }
  }

  // If neither field contained a valid (or explicit null) value, ignore the malformed entry
  if (!keyValid && !btnValid) {
    return null;
  }

  return { key: nextKey, gamepadButton: nextBtn };
}

function mergeControlBindings(
  existing: ControlBindings | undefined,
  rawPatch: unknown,
): ControlBindings | undefined {
  if (rawPatch === undefined) return existing ? cloneControlBindings(existing) : undefined;
  if (!rawPatch || typeof rawPatch !== 'object' || Array.isArray(rawPatch)) {
    return existing ? cloneControlBindings(existing) : undefined;
  }
  const src = rawPatch as Record<string, unknown>;
  const entries = Object.entries(src);
  // Explicit empty object clears custom bindings cleanly
  if (entries.length === 0) {
    return {};
  }

  const next: ControlBindings = existing ? cloneControlBindings(existing) : {};
  for (const [actionKey, bindingVal] of entries) {
    if (FORBIDDEN_KEYS.has(actionKey) || !VALID_BINDABLE_ACTION_SET.has(actionKey)) {
      continue;
    }
    const actionId = actionKey as BindableActionId;
    const sanitized = sanitizeActionBinding(bindingVal, next[actionId]);
    if (sanitized !== null) {
      next[actionId] = sanitized;
    }
  }
  return next;
}

function cloneControlBindings(bindings: ControlBindings): ControlBindings {
  const out: ControlBindings = {};
  for (const [k, v] of Object.entries(bindings)) {
    if (VALID_BINDABLE_ACTION_SET.has(k) && v) {
      out[k as BindableActionId] = {
        key: v.key,
        gamepadButton: v.gamepadButton,
      };
    }
  }
  return out;
}

function clonePreferences(prefs: UserPreferences): UserPreferences {
  const out: UserPreferences = {};
  if (prefs.driveMode !== undefined) out.driveMode = prefs.driveMode;
  if (prefs.speedProfile !== undefined) out.speedProfile = prefs.speedProfile;
  if (prefs.alliance !== undefined) out.alliance = prefs.alliance;
  if (prefs.gamepadCalibration !== undefined) {
    out.gamepadCalibration = { ...prefs.gamepadCalibration };
  }
  if (prefs.controlBindings !== undefined) {
    out.controlBindings = cloneControlBindings(prefs.controlBindings);
  }
  return out;
}

function cloneTrainingPBs(pbs: Record<string, TrainingPBRecord>): Record<string, TrainingPBRecord> {
  const out: Record<string, TrainingPBRecord> = {};
  for (const [scenarioId, rec] of Object.entries(pbs)) {
    if (VALID_SCENARIO_SET.has(scenarioId) && rec) {
      out[scenarioId] = {
        bestTimeSec: rec.bestTimeSec,
        medal: rec.medal,
        attempts: rec.attempts,
        updatedAt: rec.updatedAt,
      };
    }
  }
  return out;
}

function cloneProfile(profile: UserProfileData): UserProfileData {
  return {
    trainingPBs: cloneTrainingPBs(profile.trainingPBs),
    preferences: clonePreferences(profile.preferences),
    updatedAt: profile.updatedAt,
  };
}

function createEmptyProfile(nowIso = new Date().toISOString()): UserProfileData {
  return {
    trainingPBs: {},
    preferences: {},
    updatedAt: nowIso,
  };
}

function hasCustomControlBindings(bindings: ControlBindings | undefined): boolean {
  if (!bindings) return false;
  for (const [actionKey, binding] of Object.entries(bindings)) {
    if (!VALID_BINDABLE_ACTION_SET.has(actionKey) || !binding) continue;
    const def = DEFAULT_CONTROL_BINDINGS[actionKey as BindableActionId];
    if (binding.key !== def.key || binding.gamepadButton !== def.gamepadButton) {
      return true;
    }
  }
  return false;
}

function sanitizeStoredPreferences(raw: unknown): UserPreferences {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const src = raw as Record<string, unknown>;
  const out: UserPreferences = {};

  if (typeof src.driveMode === 'string' && VALID_DRIVE_MODES.has(src.driveMode as DriveMode)) {
    out.driveMode = src.driveMode as DriveMode;
  }
  if (
    typeof src.speedProfile === 'string' &&
    VALID_SPEED_PROFILES.has(src.speedProfile as SpeedProfile)
  ) {
    out.speedProfile = src.speedProfile as SpeedProfile;
  }
  if (typeof src.alliance === 'string' && VALID_ALLIANCES.has(src.alliance as AllianceColor)) {
    out.alliance = src.alliance as AllianceColor;
  }
  if (src.gamepadCalibration !== undefined) {
    const cal = sanitizeGamepadCalibration(src.gamepadCalibration);
    if (cal) out.gamepadCalibration = cal;
  }
  if (src.controlBindings !== undefined) {
    const merged = mergeControlBindings(undefined, src.controlBindings);
    if (merged !== undefined) out.controlBindings = merged;
  }

  return out;
}

function sanitizeStoredTrainingPBs(
  raw: unknown,
  fallbackIso: string,
): Record<string, TrainingPBRecord> {
  const out: Record<string, TrainingPBRecord> = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  for (const [scenarioId, val] of Object.entries(raw as Record<string, unknown>)) {
    if (FORBIDDEN_KEYS.has(scenarioId) || !VALID_SCENARIO_SET.has(scenarioId)) continue;
    if (!val || typeof val !== 'object' || Array.isArray(val)) continue;
    const rec = val as Record<string, unknown>;
    const bestTimeSec = sanitizeTimeSec(rec.bestTimeSec);
    const medal = sanitizeMedal(rec.medal);
    if (bestTimeSec === null || medal === null) continue;
    const attempts = sanitizeAttempts(rec.attempts) ?? 1;
    const updatedAt = sanitizeIsoTimestamp(rec.updatedAt, fallbackIso);
    out[scenarioId] = { bestTimeSec, medal, attempts, updatedAt };
  }
  return out;
}

function mergePBRecord(existing: TrainingPBRecord | undefined, incoming: TrainingPBRecord): {
  record: TrainingPBRecord;
  changed: boolean;
} {
  if (!existing) {
    return { record: { ...incoming }, changed: true };
  }
  const nextAttempts = Math.max(existing.attempts, incoming.attempts);
  const isStrictlyFaster = incoming.bestTimeSec < existing.bestTimeSec;
  const isEqualWithBetterMedal =
    incoming.bestTimeSec === existing.bestTimeSec &&
    MEDAL_RANK[incoming.medal] > MEDAL_RANK[existing.medal];

  if (isStrictlyFaster || isEqualWithBetterMedal) {
    return {
      record: {
        bestTimeSec: incoming.bestTimeSec,
        medal: incoming.medal,
        attempts: nextAttempts,
        updatedAt: incoming.updatedAt,
      },
      changed: true,
    };
  }
  if (nextAttempts !== existing.attempts) {
    return {
      record: {
        ...existing,
        attempts: nextAttempts,
      },
      changed: true,
    };
  }
  return { record: existing, changed: false };
}

export class UserProfileStore {
  private readonly filePath: string;
  private readonly redis: RedisKvStore | null;
  private readonly keyPrefix: string;
  private profiles = new Map<string, UserProfileData>();
  private remoteWriteChain: Promise<void> = Promise.resolve();

  constructor(options: UserProfileStoreOptions) {
    fs.mkdirSync(options.dataDir, { recursive: true });
    this.filePath = path.join(options.dataDir, 'user_profiles.json');
    this.redis = options.redis ?? null;
    const rawPrefix = (options.keyPrefix ?? process.env.UPSTASH_REDIS_KEY_PREFIX ?? 'frc_sim').trim();
    this.keyPrefix = rawPrefix.length > 0 ? rawPrefix : 'frc_sim';

    this.loadFromDisk();
  }

  private get redisKey(): string {
    return `${this.keyPrefix}:user_profiles:v1`;
  }

  public isRemoteStorageEnabled(): boolean {
    return this.redis !== null;
  }

  private parseProfilesPayload(raw: unknown): Map<string, UserProfileData> {
    const out = new Map<string, UserProfileData>();
    if (!raw) return out;

    let parsed: Partial<PersistedUserProfilesFile> | null = null;
    if (typeof raw === 'string') {
      parsed = JSON.parse(raw) as Partial<PersistedUserProfilesFile>;
    } else if (typeof raw === 'object' && !Array.isArray(raw)) {
      parsed = raw as Partial<PersistedUserProfilesFile>;
    }
    if (!parsed || !parsed.profiles || typeof parsed.profiles !== 'object' || Array.isArray(parsed.profiles)) {
      return out;
    }

    const nowIso = new Date().toISOString();
    for (const [userId, val] of Object.entries(parsed.profiles as Record<string, unknown>)) {
      if (FORBIDDEN_KEYS.has(userId) || typeof userId !== 'string' || userId.trim().length === 0) {
        continue;
      }
      if (!val || typeof val !== 'object' || Array.isArray(val)) continue;
      const src = val as Record<string, unknown>;
      const updatedAt = sanitizeIsoTimestamp(src.updatedAt, nowIso);
      const trainingPBs = sanitizeStoredTrainingPBs(src.trainingPBs, updatedAt);
      const preferences = sanitizeStoredPreferences(src.preferences);
      out.set(userId, { trainingPBs, preferences, updatedAt });
    }
    return out;
  }

  private enqueueRemoteWrite(payload: PersistedUserProfilesFile): void {
    if (!this.redis) return;
    const redis = this.redis;
    const key = this.redisKey;
    const run = async () => {
      try {
        await redis.set(key, payload);
      } catch (err) {
        console.error('[profiles] Failed to persist user profiles to Upstash Redis:', err);
      }
    };
    this.remoteWriteChain = this.remoteWriteChain.then(run);
  }

  public async flushRemoteWrites(): Promise<void> {
    await this.remoteWriteChain;
  }

  public async hydrateFromRedis(): Promise<void> {
    if (!this.redis) return;

    let remoteLoaded = false;
    let remoteProfiles = new Map<string, UserProfileData>();
    try {
      const raw = await this.redis.get<PersistedUserProfilesFile | string>(this.redisKey);
      if (raw !== null && raw !== undefined) {
        remoteProfiles = this.parseProfilesPayload(raw);
        remoteLoaded = true;
      }
    } catch (err) {
      console.error(
        '[profiles] Failed to hydrate user profiles from Upstash Redis; using local disk fallback:',
        err,
      );
      return;
    }

    if (remoteLoaded) {
      let dirtyRemote = false;
      const merged = new Map<string, UserProfileData>();
      for (const [userId, remoteProfile] of remoteProfiles.entries()) {
        merged.set(userId, cloneProfile(remoteProfile));
      }

      for (const [userId, localProfile] of this.profiles.entries()) {
        const remote = merged.get(userId);
        if (!remote) {
          merged.set(userId, cloneProfile(localProfile));
          dirtyRemote = true;
          continue;
        }
        // Merge training PBs keeping faster times
        for (const [scenarioId, localPB] of Object.entries(localProfile.trainingPBs)) {
          const { record, changed } = mergePBRecord(remote.trainingPBs[scenarioId], localPB);
          if (changed) {
            remote.trainingPBs[scenarioId] = record;
            dirtyRemote = true;
          }
        }
        // Keep newer preferences if local is strictly newer
        const localMs = Date.parse(localProfile.updatedAt);
        const remoteMs = Date.parse(remote.updatedAt);
        if (!Number.isNaN(localMs) && (Number.isNaN(remoteMs) || localMs > remoteMs)) {
          remote.preferences = clonePreferences(localProfile.preferences);
          remote.updatedAt = localProfile.updatedAt;
          dirtyRemote = true;
        }
      }

      this.profiles = merged;
      this.saveToDisk(dirtyRemote);
    } else if (this.profiles.size > 0) {
      this.saveToDisk(true);
    }

    await this.flushRemoteWrites();
  }

  private loadFromDisk(): void {
    if (!fs.existsSync(this.filePath)) return;
    try {
      const raw = fs.readFileSync(this.filePath, 'utf8');
      this.profiles = this.parseProfilesPayload(raw);
    } catch (err) {
      console.warn('[profiles] Could not load user_profiles.json; starting with empty profile store:', err);
      this.profiles = new Map();
    }
  }

  private saveToDisk(syncRemote = true): void {
    const profilesObj: Record<string, UserProfileData> = {};
    for (const [userId, profile] of this.profiles.entries()) {
      profilesObj[userId] = cloneProfile(profile);
    }
    const payload: PersistedUserProfilesFile = {
      version: 1,
      profiles: profilesObj,
    };
    const tmpPath = `${this.filePath}.${crypto.randomBytes(4).toString('hex')}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(payload, null, 2), { mode: 0o600 });
    fs.renameSync(tmpPath, this.filePath);
    if (syncRemote) {
      this.enqueueRemoteWrite(payload);
    }
  }

  private getOrCreateMutable(userId: string): UserProfileData {
    let profile = this.profiles.get(userId);
    if (!profile) {
      profile = createEmptyProfile();
      this.profiles.set(userId, profile);
    }
    return profile;
  }

  public getProfile(userId: string): UserProfileData {
    const existing = this.profiles.get(userId);
    if (!existing) {
      return createEmptyProfile();
    }
    return cloneProfile(existing);
  }

  public updatePreferences(userId: string, patch: Partial<UserPreferences>): UserProfileData {
    const profile = this.getOrCreateMutable(userId);
    if (!patch || typeof patch !== 'object' || Array.isArray(patch)) {
      return cloneProfile(profile);
    }

    const src = patch as Record<string, unknown>;
    const prefs = profile.preferences;

    if (typeof src.driveMode === 'string' && VALID_DRIVE_MODES.has(src.driveMode as DriveMode)) {
      prefs.driveMode = src.driveMode as DriveMode;
    }
    if (
      typeof src.speedProfile === 'string' &&
      VALID_SPEED_PROFILES.has(src.speedProfile as SpeedProfile)
    ) {
      prefs.speedProfile = src.speedProfile as SpeedProfile;
    }
    if (typeof src.alliance === 'string' && VALID_ALLIANCES.has(src.alliance as AllianceColor)) {
      prefs.alliance = src.alliance as AllianceColor;
    }
    if (src.gamepadCalibration !== undefined) {
      const mergedCal = sanitizeGamepadCalibration(
        src.gamepadCalibration,
        prefs.gamepadCalibration ?? DEFAULT_GAMEPAD_CALIBRATION,
      );
      if (mergedCal) {
        prefs.gamepadCalibration = mergedCal;
      }
    }
    if (src.controlBindings !== undefined) {
      const mergedBindings = mergeControlBindings(prefs.controlBindings, src.controlBindings);
      if (mergedBindings !== undefined) {
        prefs.controlBindings = mergedBindings;
      }
    }

    profile.updatedAt = new Date().toISOString();
    this.saveToDisk();
    return cloneProfile(profile);
  }

  public recordTrainingPB(userId: string, input: RecordTrainingPBInput): UserProfileData {
    if (!input || typeof input !== 'object') {
      throw new ProfileError(400, 'INVALID_TRAINING_RECORD', 'Training record payload is required.');
    }
    if (typeof input.scenarioId !== 'string' || !VALID_SCENARIO_SET.has(input.scenarioId)) {
      throw new ProfileError(400, 'INVALID_SCENARIO', `Unknown training scenario: ${String(input.scenarioId)}`);
    }
    const bestTimeSec = sanitizeTimeSec(input.bestTimeSec);
    if (bestTimeSec === null) {
      throw new ProfileError(
        400,
        'INVALID_TIME',
        `bestTimeSec must be a finite number between ${MIN_PB_TIME_SEC} and ${MAX_PB_TIME_SEC}.`,
      );
    }
    const medal = sanitizeMedal(input.medal);
    if (medal === null) {
      throw new ProfileError(400, 'INVALID_MEDAL', `Invalid medal tier: ${String(input.medal)}`);
    }

    const nowIso = new Date().toISOString();
    const updatedAt = sanitizeIsoTimestamp(input.updatedAt, nowIso);
    const suppliedAttempts = sanitizeAttempts(input.attempts);

    const profile = this.getOrCreateMutable(userId);
    const existing = profile.trainingPBs[input.scenarioId];

    if (!existing) {
      profile.trainingPBs[input.scenarioId] = {
        bestTimeSec,
        medal,
        attempts: suppliedAttempts ?? 1,
        updatedAt,
      };
    } else {
      const nextAttempts = Math.min(
        MAX_ATTEMPTS,
        Math.max(existing.attempts + 1, suppliedAttempts ?? 0),
      );
      const isStrictlyFaster = bestTimeSec < existing.bestTimeSec;
      const isEqualWithBetterMedal =
        bestTimeSec === existing.bestTimeSec && MEDAL_RANK[medal] > MEDAL_RANK[existing.medal];

      if (isStrictlyFaster || isEqualWithBetterMedal) {
        profile.trainingPBs[input.scenarioId] = {
          bestTimeSec,
          medal,
          attempts: nextAttempts,
          updatedAt,
        };
      } else {
        profile.trainingPBs[input.scenarioId] = {
          ...existing,
          attempts: nextAttempts,
        };
      }
    }

    profile.updatedAt = nowIso;
    this.saveToDisk();
    return cloneProfile(profile);
  }

  public mergeTrainingPBs(
    userId: string,
    pbs: Record<string, Partial<TrainingPBRecord>>,
  ): UserProfileData {
    if (!pbs || typeof pbs !== 'object' || Array.isArray(pbs)) {
      return this.getProfile(userId);
    }

    const nowIso = new Date().toISOString();
    const profile = this.getOrCreateMutable(userId);
    let anyChanged = false;

    for (const [scenarioId, rawRec] of Object.entries(pbs)) {
      if (FORBIDDEN_KEYS.has(scenarioId) || !VALID_SCENARIO_SET.has(scenarioId)) continue;
      if (!rawRec || typeof rawRec !== 'object' || Array.isArray(rawRec)) continue;

      const bestTimeSec = sanitizeTimeSec(rawRec.bestTimeSec);
      const medal = sanitizeMedal(rawRec.medal);
      if (bestTimeSec === null || medal === null) continue;

      const attempts = sanitizeAttempts(rawRec.attempts) ?? 1;
      const updatedAt = sanitizeIsoTimestamp(rawRec.updatedAt, nowIso);

      const { record, changed } = mergePBRecord(profile.trainingPBs[scenarioId], {
        bestTimeSec,
        medal,
        attempts,
        updatedAt,
      });
      if (changed) {
        profile.trainingPBs[scenarioId] = record;
        anyChanged = true;
      }
    }

    if (anyChanged) {
      profile.updatedAt = nowIso;
      this.saveToDisk();
    }
    return cloneProfile(profile);
  }

  public clearTrainingPBs(userId: string): UserProfileData {
    const profile = this.getOrCreateMutable(userId);
    profile.trainingPBs = {};
    profile.updatedAt = new Date().toISOString();
    this.saveToDisk();
    return cloneProfile(profile);
  }

  public deleteUser(userId: string): void {
    if (this.profiles.delete(userId)) {
      this.saveToDisk();
    }
  }

  public buildLeaderboard(users: UserPublic[]): {
    scenarios: Record<string, LeaderboardEntry[]>;
    overall: OverallLeaderboardEntry[];
  } {
    const scenarios: Record<string, LeaderboardEntry[]> = {};
    for (const scenarioId of VALID_SCENARIO_IDS) {
      scenarios[scenarioId] = [];
    }
    const overall: OverallLeaderboardEntry[] = [];

    for (const user of users) {
      if (!user.enabled) continue;
      const profile = this.profiles.get(user.id);
      if (!profile) continue;

      let goldCount = 0;
      let silverCount = 0;
      let bronzeCount = 0;
      let completedDrills = 0;
      let totalBestTimeSec = 0;

      for (const scenarioId of VALID_SCENARIO_IDS) {
        const pb = profile.trainingPBs[scenarioId];
        if (!pb) continue;
        scenarios[scenarioId].push({
          userId: user.id,
          username: user.username,
          displayName: user.displayName,
          bestTimeSec: pb.bestTimeSec,
          medal: pb.medal,
          attempts: pb.attempts,
          updatedAt: pb.updatedAt,
        });
        completedDrills += 1;
        totalBestTimeSec += pb.bestTimeSec;
        if (pb.medal === 'gold') goldCount += 1;
        else if (pb.medal === 'silver') silverCount += 1;
        else if (pb.medal === 'bronze') bronzeCount += 1;
      }

      if (completedDrills > 0) {
        overall.push({
          userId: user.id,
          username: user.username,
          displayName: user.displayName,
          medalsTotal: goldCount + silverCount + bronzeCount,
          goldCount,
          silverCount,
          bronzeCount,
          completedDrills,
          totalBestTimeSec: roundTimeSec(totalBestTimeSec),
        });
      }
    }

    for (const scenarioId of VALID_SCENARIO_IDS) {
      scenarios[scenarioId].sort((a, b) => {
        if (a.bestTimeSec !== b.bestTimeSec) return a.bestTimeSec - b.bestTimeSec;
        const timeCmp = a.updatedAt.localeCompare(b.updatedAt);
        if (timeCmp !== 0) return timeCmp;
        return a.username.localeCompare(b.username);
      });
    }

    overall.sort((a, b) => {
      if (b.medalsTotal !== a.medalsTotal) return b.medalsTotal - a.medalsTotal;
      if (b.goldCount !== a.goldCount) return b.goldCount - a.goldCount;
      if (b.silverCount !== a.silverCount) return b.silverCount - a.silverCount;
      if (a.totalBestTimeSec !== b.totalBestTimeSec) return a.totalBestTimeSec - b.totalBestTimeSec;
      return a.username.localeCompare(b.username);
    });

    return { scenarios, overall };
  }

  public buildAdminProgress(users: UserPublic[]): AdminDriverProgress[] {
    const out: AdminDriverProgress[] = [];

    for (const user of users) {
      const profile = this.profiles.get(user.id);
      const trainingPBs = profile ? cloneTrainingPBs(profile.trainingPBs) : {};

      let goldCount = 0;
      let silverCount = 0;
      let bronzeCount = 0;
      for (const scenarioId of VALID_SCENARIO_IDS) {
        const pb = trainingPBs[scenarioId];
        if (!pb) continue;
        if (pb.medal === 'gold') goldCount += 1;
        else if (pb.medal === 'silver') silverCount += 1;
        else if (pb.medal === 'bronze') bronzeCount += 1;
      }

      out.push({
        userId: user.id,
        username: user.username,
        displayName: user.displayName,
        role: user.role,
        enabled: user.enabled,
        lastLoginAt: user.lastLoginAt,
        medalsTotal: goldCount + silverCount + bronzeCount,
        goldCount,
        silverCount,
        bronzeCount,
        trainingPBs,
        hasCustomBindings: hasCustomControlBindings(profile?.preferences.controlBindings),
      });
    }

    out.sort((a, b) => {
      if (b.medalsTotal !== a.medalsTotal) return b.medalsTotal - a.medalsTotal;
      return a.username.localeCompare(b.username);
    });

    return out;
  }
}
