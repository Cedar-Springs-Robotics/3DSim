import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { RedisKvStore } from '../src/lib/redis.js';
import { SimServer } from '../src/server.js';
import type {
  AdminDriverProgress,
  LeaderboardEntry,
  OverallLeaderboardEntry,
  UserProfileData,
  UserPublic,
} from '../src/types.js';
import { ProfileError, UserProfileStore, VALID_SCENARIO_IDS } from '../src/userProfiles.js';

const tempDirs: string[] = [];
const activeServers: SimServer[] = [];

function makeTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'frc-sim-profiles-test-'));
  tempDirs.push(dir);
  return dir;
}

class MemoryRedisStore implements RedisKvStore {
  public readonly data = new Map<string, unknown>();

  async get<T = unknown>(key: string): Promise<T | null> {
    if (!this.data.has(key)) return null;
    return JSON.parse(JSON.stringify(this.data.get(key))) as T;
  }

  async set(key: string, value: unknown): Promise<'OK'> {
    this.data.set(key, JSON.parse(JSON.stringify(value)));
    return 'OK';
  }
}

function makeUser(overrides: Partial<UserPublic> & { id: string; username: string }): UserPublic {
  return {
    id: overrides.id,
    username: overrides.username,
    displayName: overrides.displayName ?? overrides.username,
    role: overrides.role ?? 'player',
    enabled: overrides.enabled ?? true,
    createdAt: overrides.createdAt ?? '2026-01-01T00:00:00.000Z',
    lastLoginAt: overrides.lastLoginAt ?? null,
  };
}

afterEach(async () => {
  while (activeServers.length > 0) {
    const srv = activeServers.pop()!;
    await srv.close();
  }
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    fs.rmSync(dir, { recursive: true, force: true });
  }
  vi.restoreAllMocks();
});

describe('UserProfileStore — Disk & Redis Persistence', () => {
  it('persists profiles to local disk and reloads cleanly with deep cloning', () => {
    const dir = makeTempDir();
    const store1 = new UserProfileStore({ dataDir: dir });

    // Unknown user returns clean empty profile
    const empty = store1.getProfile('u-new');
    expect(empty.trainingPBs).toEqual({});
    expect(empty.preferences).toEqual({});

    store1.updatePreferences('u1', {
      driveMode: 'arcade',
      speedProfile: 'turbo',
      alliance: 'red',
      gamepadCalibration: { deadband: 0.12, expo: 1.8, invertX: true, invertY: false, invertRot: true },
      controlBindings: {
        intake: { key: 'KeyQ', gamepadButton: 0 },
        shootSpeaker: { key: null, gamepadButton: 7 },
      },
    });
    store1.recordTrainingPB('u1', {
      scenarioId: 'figure8',
      bestTimeSec: 12.3456,
      medal: 'gold',
    });

    // Mutating returned profile does not mutate internal store state
    const fetched = store1.getProfile('u1');
    fetched.trainingPBs.figure8.bestTimeSec = 0.5;
    fetched.preferences.driveMode = 'tank';
    expect(store1.getProfile('u1').trainingPBs.figure8.bestTimeSec).toBe(12.346);
    expect(store1.getProfile('u1').preferences.driveMode).toBe('arcade');

    // Reload from disk in a fresh store instance
    const store2 = new UserProfileStore({ dataDir: dir });
    const reloaded = store2.getProfile('u1');
    expect(reloaded.trainingPBs.figure8).toMatchObject({
      bestTimeSec: 12.346,
      medal: 'gold',
      attempts: 1,
    });
    expect(reloaded.preferences).toEqual({
      driveMode: 'arcade',
      speedProfile: 'turbo',
      alliance: 'red',
      gamepadCalibration: { deadband: 0.12, expo: 1.8, invertX: true, invertY: false, invertRot: true },
      controlBindings: {
        intake: { key: 'KeyQ', gamepadButton: 0 },
        shootSpeaker: { key: null, gamepadButton: 7 },
      },
    });
  });

  it('hydrates from Upstash Redis across ephemeral disk wipes and falls back gracefully on Redis errors', async () => {
    const mockRedis = new MemoryRedisStore();
    const dir1 = makeTempDir();

    const store1 = new UserProfileStore({
      dataDir: dir1,
      redis: mockRedis,
      keyPrefix: 'team9721',
    });
    expect(store1.isRemoteStorageEnabled()).toBe(true);
    await store1.hydrateFromRedis();

    store1.recordTrainingPB('u1', {
      scenarioId: 'box-dock',
      bestTimeSec: 18.42,
      medal: 'silver',
    });
    store1.updatePreferences('u1', {
      driveMode: 'swerve-robot',
      controlBindings: { smartAction: { key: 'KeyE', gamepadButton: null } },
    });
    await store1.flushRemoteWrites();

    expect(mockRedis.data.has('team9721:user_profiles:v1')).toBe(true);

    // Simulate full local disk wipe with a brand new empty dir
    const dir2 = makeTempDir();
    const store2 = new UserProfileStore({
      dataDir: dir2,
      redis: mockRedis,
      keyPrefix: 'team9721',
    });
    await store2.hydrateFromRedis();

    const restored = store2.getProfile('u1');
    expect(restored.trainingPBs['box-dock']?.bestTimeSec).toBe(18.42);
    expect(restored.trainingPBs['box-dock']?.medal).toBe('silver');
    expect(restored.preferences.driveMode).toBe('swerve-robot');
    expect(restored.preferences.controlBindings?.smartAction).toEqual({
      key: 'KeyE',
      gamepadButton: null,
    });

    // Failing Redis never crashes hydration or writes
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const failingRedis: RedisKvStore = {
      async get() {
        throw new Error('simulated upstash read failure');
      },
      async set() {
        throw new Error('simulated upstash write failure');
      },
    };
    const store3 = new UserProfileStore({
      dataDir: dir2,
      redis: failingRedis,
      keyPrefix: 'team9721',
    });
    await store3.hydrateFromRedis();
    expect(store3.getProfile('u1').trainingPBs['box-dock']?.bestTimeSec).toBe(18.42);

    store3.recordTrainingPB('u1', {
      scenarioId: 'box-dock',
      bestTimeSec: 15.1,
      medal: 'gold',
    });
    await store3.flushRemoteWrites();
    expect(store3.getProfile('u1').trainingPBs['box-dock']?.bestTimeSec).toBe(15.1);
    expect(consoleSpy).toHaveBeenCalled();
  });
});

describe('UserProfileStore — PB Merge Logic, Sanitization & Preferences', () => {
  it('never regresses a faster PB, increments attempts, and merges bulk PBs cleanly', () => {
    const dir = makeTempDir();
    const store = new UserProfileStore({ dataDir: dir });

    // Initial run
    const p1 = store.recordTrainingPB('u1', {
      scenarioId: 'figure8',
      bestTimeSec: 20.5,
      medal: 'bronze',
    });
    expect(p1.trainingPBs.figure8).toMatchObject({ bestTimeSec: 20.5, medal: 'bronze', attempts: 1 });

    // Faster run improves time & medal and increments attempts
    const p2 = store.recordTrainingPB('u1', {
      scenarioId: 'figure8',
      bestTimeSec: 14.25,
      medal: 'gold',
    });
    expect(p2.trainingPBs.figure8).toMatchObject({ bestTimeSec: 14.25, medal: 'gold', attempts: 2 });

    // Slower run does NOT overwrite bestTimeSec or medal, but increments attempts
    const p3 = store.recordTrainingPB('u1', {
      scenarioId: 'figure8',
      bestTimeSec: 18.9,
      medal: 'silver',
    });
    expect(p3.trainingPBs.figure8).toMatchObject({ bestTimeSec: 14.25, medal: 'gold', attempts: 3 });

    // Bulk merge keeps faster local PB for one drill, ignores slower for existing, ignores unknown drill IDs
    const p4 = store.mergeTrainingPBs('u1', {
      figure8: { bestTimeSec: 19.0, medal: 'silver', attempts: 1 },
      'cycle-rush': { bestTimeSec: 22.1234, medal: 'silver' },
      'blind-pov': { bestTimeSec: 31.5, medal: 'bronze', attempts: 4 },
      'not-a-real-drill': { bestTimeSec: 5.0, medal: 'gold' },
      '__proto__': { bestTimeSec: 1.0, medal: 'gold' },
    });
    expect(p4.trainingPBs.figure8).toMatchObject({ bestTimeSec: 14.25, medal: 'gold', attempts: 3 });
    expect(p4.trainingPBs['cycle-rush']).toMatchObject({ bestTimeSec: 22.123, medal: 'silver', attempts: 1 });
    expect(p4.trainingPBs['blind-pov']).toMatchObject({ bestTimeSec: 31.5, medal: 'bronze', attempts: 4 });
    expect(p4.trainingPBs['not-a-real-drill']).toBeUndefined();

    // Clear removes all training PBs without touching preferences
    store.updatePreferences('u1', { driveMode: 'tank' });
    const cleared = store.clearTrainingPBs('u1');
    expect(cleared.trainingPBs).toEqual({});
    expect(cleared.preferences.driveMode).toBe('tank');
  });

  it('strictly sanitizes invalid scenarioIds, times, medals, bindings, and gamepad calibration', () => {
    const dir = makeTempDir();
    const store = new UserProfileStore({ dataDir: dir });

    // Invalid scenario IDs are rejected
    expect(() =>
      store.recordTrainingPB('u1', { scenarioId: 'invalid-drill', bestTimeSec: 10, medal: 'gold' }),
    ).toThrowError(ProfileError);
    expect(() =>
      store.recordTrainingPB('u1', { scenarioId: 'free', bestTimeSec: 10, medal: 'gold' }),
    ).toThrowError(ProfileError);

    // Out-of-range times and invalid medals are rejected
    expect(() =>
      store.recordTrainingPB('u1', { scenarioId: 'figure8', bestTimeSec: 0.05, medal: 'gold' }),
    ).toThrowError(ProfileError);
    expect(() =>
      store.recordTrainingPB('u1', { scenarioId: 'figure8', bestTimeSec: 4000, medal: 'gold' }),
    ).toThrowError(ProfileError);
    expect(() =>
      store.recordTrainingPB('u1', { scenarioId: 'figure8', bestTimeSec: Number.NaN, medal: 'gold' }),
    ).toThrowError(ProfileError);
    expect(() =>
      store.recordTrainingPB('u1', {
        scenarioId: 'figure8',
        bestTimeSec: 12,
        medal: 'platinum' as 'gold',
      }),
    ).toThrowError(ProfileError);

    // Valid preferences + sanitization of invalid keys, buttons, calibration bounds, and unbinding to null
    const updated = store.updatePreferences('u1', {
      driveMode: 'invalid-mode' as 'arcade',
      speedProfile: 'rookie',
      alliance: 'blue',
      gamepadCalibration: {
        deadband: 0.99, // clamped to 0.25
        expo: 0.2, // clamped to 1.0
        invertX: true,
        invertY: false,
        invertRot: true,
      },
      controlBindings: {
        intake: { key: 'KeyQ', gamepadButton: 0 },
        shootSpeaker: { key: '<script>alert(1)</script>', gamepadButton: 5 }, // invalid key -> null, valid btn -> 5
        scoreAmp: { key: 'KeyC', gamepadButton: 99 }, // valid key, out-of-range button -> null
        smartAction: { key: 'bad key!', gamepadButton: -1 }, // both invalid -> skipped
        ...({ unknownAction: { key: 'KeyA', gamepadButton: 1 } } as Record<string, unknown>),
      },
    });

    expect(updated.preferences.driveMode).toBeUndefined();
    expect(updated.preferences.speedProfile).toBe('rookie');
    expect(updated.preferences.alliance).toBe('blue');
    expect(updated.preferences.gamepadCalibration).toEqual({
      deadband: 0.25,
      expo: 1.0,
      invertX: true,
      invertY: false,
      invertRot: true,
    });
    expect(updated.preferences.controlBindings).toEqual({
      intake: { key: 'KeyQ', gamepadButton: 0 },
      shootSpeaker: { key: null, gamepadButton: 5 },
      scoreAmp: { key: 'KeyC', gamepadButton: null },
    });

    // Deep-merge gamepadCalibration and unbind key/button explicitly with null
    const updated2 = store.updatePreferences('u1', {
      gamepadCalibration: { deadband: 0.01 } as unknown as {
        deadband: number;
        expo: number;
        invertX: boolean;
        invertY: boolean;
        invertRot: boolean;
      },
      controlBindings: {
        intake: { key: null, gamepadButton: null },
      },
    });
    expect(updated2.preferences.gamepadCalibration).toEqual({
      deadband: 0.02, // clamped to min 0.02 while preserving expo & inverts
      expo: 1.0,
      invertX: true,
      invertY: false,
      invertRot: true,
    });
    expect(updated2.preferences.controlBindings?.intake).toEqual({
      key: null,
      gamepadButton: null,
    });
    // Preserves previously set shootSpeaker binding
    expect(updated2.preferences.controlBindings?.shootSpeaker).toEqual({
      key: null,
      gamepadButton: 5,
    });
  });
});

describe('UserProfileStore — Leaderboard Ranking & Admin Driver Progress', () => {
  it('ranks overall leaderboard by medalsTotal > goldCount > silverCount > totalBestTimeSec and excludes disabled users', () => {
    const dir = makeTempDir();
    const store = new UserProfileStore({ dataDir: dir });

    const users: UserPublic[] = [
      makeUser({ id: 'u-alex', username: 'alex', displayName: 'Alex' }),
      makeUser({ id: 'u-bria', username: 'bria', displayName: 'Bria' }),
      makeUser({ id: 'u-carl', username: 'carl', displayName: 'Carl' }),
      makeUser({ id: 'u-dana', username: 'dana', displayName: 'Dana' }),
      makeUser({ id: 'u-disabled', username: 'disabled_ace', displayName: 'Disabled Ace', enabled: false }),
      makeUser({ id: 'u-newbie', username: 'newbie', displayName: 'Newbie' }),
    ];

    // Disabled Ace has 3 golds — must NOT appear on leaderboard, MUST appear on admin progress
    store.recordTrainingPB('u-disabled', { scenarioId: 'figure8', bestTimeSec: 5.0, medal: 'gold' });
    store.recordTrainingPB('u-disabled', { scenarioId: 'box-dock', bestTimeSec: 5.0, medal: 'gold' });
    store.recordTrainingPB('u-disabled', { scenarioId: 'field-rel-spin', bestTimeSec: 5.0, medal: 'gold' });

    // Alex: 2 medals (1 gold, 1 silver), total 25s
    store.recordTrainingPB('u-alex', { scenarioId: 'figure8', bestTimeSec: 10.0, medal: 'gold' });
    store.recordTrainingPB('u-alex', { scenarioId: 'box-dock', bestTimeSec: 15.0, medal: 'silver' });

    // Bria: 2 medals (1 gold, 1 silver), total 22s -> beats Alex on totalBestTimeSec!
    store.recordTrainingPB('u-bria', { scenarioId: 'figure8', bestTimeSec: 11.0, medal: 'gold' });
    store.recordTrainingPB('u-bria', { scenarioId: 'box-dock', bestTimeSec: 11.0, medal: 'silver' });

    // Carl: 2 medals (2 gold, 0 silver), total 30s -> beats Bria on goldCount!
    store.recordTrainingPB('u-carl', { scenarioId: 'figure8', bestTimeSec: 14.0, medal: 'gold' });
    store.recordTrainingPB('u-carl', { scenarioId: 'box-dock', bestTimeSec: 16.0, medal: 'gold' });

    // Dana: 2 medals (1 gold, 0 silver, 1 bronze), total 18s -> behind Alex on silverCount!
    store.recordTrainingPB('u-dana', { scenarioId: 'figure8', bestTimeSec: 8.0, medal: 'gold' });
    store.recordTrainingPB('u-dana', { scenarioId: 'box-dock', bestTimeSec: 10.0, medal: 'bronze' });

    // Customize a binding for Alex; set default-only bindings for Bria
    store.updatePreferences('u-alex', {
      controlBindings: { intake: { key: 'KeyQ', gamepadButton: 0 } },
    });
    store.updatePreferences('u-bria', {
      controlBindings: { intake: { key: 'KeyZ', gamepadButton: 0 } },
    });

    const board = store.buildLeaderboard(users);
    expect(Object.keys(board.scenarios)).toEqual([...VALID_SCENARIO_IDS]);

    // Per-scenario figure8 sorted ascending by bestTimeSec (disabled_ace excluded)
    expect(board.scenarios.figure8.map((e) => e.username)).toEqual(['dana', 'alex', 'bria', 'carl']);
    expect(board.scenarios['defense-gauntlet']).toEqual([]);

    // Overall tiebreakers: carl (2G) > bria (1G 1S 22s) > alex (1G 1S 25s) > dana (1G 0S 1B)
    expect(board.overall.map((e) => e.username)).toEqual(['carl', 'bria', 'alex', 'dana']);
    expect(board.overall[0]).toMatchObject({
      username: 'carl',
      medalsTotal: 2,
      goldCount: 2,
      silverCount: 0,
      bronzeCount: 0,
      completedDrills: 2,
      totalBestTimeSec: 30,
    });

    // Admin progress includes ALL users (even disabled & 0-medal newbie), sorted by medalsTotal desc then username asc
    const progress = store.buildAdminProgress(users);
    expect(progress.map((d) => d.username)).toEqual([
      'disabled_ace',
      'alex',
      'bria',
      'carl',
      'dana',
      'newbie',
    ]);
    expect(progress.find((d) => d.username === 'alex')?.hasCustomBindings).toBe(true);
    expect(progress.find((d) => d.username === 'bria')?.hasCustomBindings).toBe(false);
    expect(progress.find((d) => d.username === 'newbie')?.medalsTotal).toBe(0);
  });
});

describe('SimServer — Profile, Leaderboard & Admin Progress HTTP Endpoints', () => {
  it('enforces auth, persists preferences/PBs, serves leaderboard & admin progress, and cleans up on user delete', async () => {
    const dataDir = makeTempDir();
    const mockRedis = new MemoryRedisStore();
    const server = new SimServer({
      host: '127.0.0.1',
      port: 0,
      dataDir,
      authEnabled: true,
      adminUsername: 'admin',
      adminPassword: 'AdminPassword1!',
      corsAllowedOrigins: ['https://team9721.github.io'],
      redis: mockRedis,
      redisKeyPrefix: 'http_test',
    });
    activeServers.push(server);
    const { port } = await server.start();
    const baseUrl = `http://127.0.0.1:${port}`;

    // 1. CORS preflight advertises PUT
    const preflight = await fetch(`${baseUrl}/api/profile/preferences`, {
      method: 'OPTIONS',
      headers: { Origin: 'https://team9721.github.io' },
    });
    expect(preflight.status).toBe(204);
    expect(preflight.headers.get('access-control-allow-methods')).toContain('PUT');

    // 2. Unauthenticated profile & leaderboard requests return 401 AUTH_REQUIRED
    for (const [method, endpoint] of [
      ['GET', '/api/profile'],
      ['PUT', '/api/profile/preferences'],
      ['POST', '/api/profile/training'],
      ['DELETE', '/api/profile/training'],
      ['GET', '/api/leaderboard'],
    ] as const) {
      const res = await fetch(`${baseUrl}${endpoint}`, { method });
      expect(res.status).toBe(401);
      const body = (await res.json()) as { code: string };
      expect(body.code).toBe('AUTH_REQUIRED');
    }

    // 3. Login as admin and create driver account
    const adminLoginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'admin', password: 'AdminPassword1!' }),
    });
    const { token: adminToken } = (await adminLoginRes.json()) as { token: string };

    const createDriverRes = await fetch(`${baseUrl}/api/admin/users`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({
        username: 'driver1',
        displayName: 'Driver One',
        password: 'DriverPassword1!',
        role: 'player',
      }),
    });
    expect(createDriverRes.status).toBe(201);
    const { user: driverUser } = (await createDriverRes.json()) as { user: UserPublic };

    const driverLoginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'driver1', password: 'DriverPassword1!' }),
    });
    const { token: driverToken } = (await driverLoginRes.json()) as { token: string };

    // 4. Non-admin gets 403 on /api/admin/progress
    const forbiddenProgress = await fetch(`${baseUrl}/api/admin/progress`, {
      headers: { Authorization: `Bearer ${driverToken}` },
    });
    expect(forbiddenProgress.status).toBe(403);

    // 5. Driver updates preferences (both wrapped { preferences } and flat body)
    const putWrapped = await fetch(`${baseUrl}/api/profile/preferences`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${driverToken}`,
      },
      body: JSON.stringify({
        preferences: {
          driveMode: 'arcade',
          controlBindings: { intake: { key: 'KeyQ', gamepadButton: null } },
        },
      }),
    });
    expect(putWrapped.status).toBe(200);
    const wrappedData = (await putWrapped.json()) as { profile: UserProfileData };
    expect(wrappedData.profile.preferences.driveMode).toBe('arcade');
    expect(wrappedData.profile.preferences.controlBindings?.intake).toEqual({
      key: 'KeyQ',
      gamepadButton: null,
    });

    const putFlat = await fetch(`${baseUrl}/api/profile/preferences`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${driverToken}`,
      },
      body: JSON.stringify({ speedProfile: 'turbo', alliance: 'red' }),
    });
    expect(putFlat.status).toBe(200);
    const flatData = (await putFlat.json()) as { profile: UserProfileData };
    expect(flatData.profile.preferences.driveMode).toBe('arcade');
    expect(flatData.profile.preferences.speedProfile).toBe('turbo');
    expect(flatData.profile.preferences.alliance).toBe('red');

    // 6. Driver submits single PB, bulk PBs, and invalid PB (400)
    const badPbRes = await fetch(`${baseUrl}/api/profile/training`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${driverToken}`,
      },
      body: JSON.stringify({ scenarioId: 'nonexistent', bestTimeSec: 12.3, medal: 'gold' }),
    });
    expect(badPbRes.status).toBe(400);

    const singlePbRes = await fetch(`${baseUrl}/api/profile/training`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${driverToken}`,
      },
      body: JSON.stringify({ scenarioId: 'figure8', bestTimeSec: 13.5, medal: 'gold' }),
    });
    expect(singlePbRes.status).toBe(200);

    const bulkPbRes = await fetch(`${baseUrl}/api/profile/training`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${driverToken}`,
      },
      body: JSON.stringify({
        trainingPBs: {
          figure8: { bestTimeSec: 19.0, medal: 'bronze' }, // slower -> ignored
          'defense-gauntlet': { bestTimeSec: 21.2, medal: 'silver' },
        },
      }),
    });
    expect(bulkPbRes.status).toBe(200);
    const bulkBody = (await bulkPbRes.json()) as { profile: UserProfileData };
    expect(bulkBody.profile.trainingPBs.figure8.bestTimeSec).toBe(13.5);
    expect(bulkBody.profile.trainingPBs['defense-gauntlet'].bestTimeSec).toBe(21.2);

    // 7. GET /api/profile returns persisted data
    const getProfileRes = await fetch(`${baseUrl}/api/profile`, {
      headers: { Authorization: `Bearer ${driverToken}` },
    });
    expect(getProfileRes.status).toBe(200);
    const getProfileBody = (await getProfileRes.json()) as { profile: UserProfileData };
    expect(getProfileBody.profile.trainingPBs.figure8.medal).toBe('gold');

    // 8. GET /api/leaderboard returns driver1 standings
    const leaderboardRes = await fetch(`${baseUrl}/api/leaderboard`, {
      headers: { Authorization: `Bearer ${driverToken}` },
    });
    expect(leaderboardRes.status).toBe(200);
    const leaderboardBody = (await leaderboardRes.json()) as {
      scenarios: Record<string, LeaderboardEntry[]>;
      overall: OverallLeaderboardEntry[];
    };
    expect(leaderboardBody.scenarios.figure8).toHaveLength(1);
    expect(leaderboardBody.scenarios.figure8[0].username).toBe('driver1');
    expect(leaderboardBody.overall[0]).toMatchObject({
      username: 'driver1',
      medalsTotal: 2,
      goldCount: 1,
      silverCount: 1,
    });

    // 9. Admin GET /api/admin/progress returns both admin and driver1
    const progressRes = await fetch(`${baseUrl}/api/admin/progress`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    expect(progressRes.status).toBe(200);
    const progressBody = (await progressRes.json()) as { drivers: AdminDriverProgress[] };
    expect(progressBody.drivers.map((d) => d.username)).toEqual(['driver1', 'admin']);
    expect(progressBody.drivers[0].hasCustomBindings).toBe(true);
    expect(progressBody.drivers[1].medalsTotal).toBe(0);

    // 10. Deleting driver1 cleans up their profile from UserProfileStore too!
    const deleteUserRes = await fetch(`${baseUrl}/api/admin/users/${driverUser.id}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    expect(deleteUserRes.status).toBe(200);

    // Profile is gone from store and leaderboard is now empty
    expect(server.userProfiles.getProfile(driverUser.id).trainingPBs).toEqual({});
    const boardAfterDelete = (await (
      await fetch(`${baseUrl}/api/leaderboard`, {
        headers: { Authorization: `Bearer ${adminToken}` },
      })
    ).json()) as { overall: OverallLeaderboardEntry[] };
    expect(boardAfterDelete.overall).toEqual([]);

    // 11. Admin records PB and clears it via DELETE /api/profile/training
    await fetch(`${baseUrl}/api/profile/training`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({ scenarioId: 'field-rel-spin', bestTimeSec: 11.4, medal: 'gold' }),
    });
    const deleteTrainingRes = await fetch(`${baseUrl}/api/profile/training`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    expect(deleteTrainingRes.status).toBe(200);
    const afterClear = (await deleteTrainingRes.json()) as { profile: UserProfileData };
    expect(afterClear.profile.trainingPBs).toEqual({});
  });

  it('supports guest profile persistence when authEnabled=false', async () => {
    const dataDir = makeTempDir();
    const server = new SimServer({
      host: '127.0.0.1',
      port: 0,
      dataDir,
      authEnabled: false,
    });
    activeServers.push(server);
    const { port } = await server.start();
    const baseUrl = `http://127.0.0.1:${port}`;

    const res1 = await fetch(`${baseUrl}/api/profile/training`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ scenarioId: 'blind-pov', bestTimeSec: 25.0, medal: 'silver' }),
    });
    expect(res1.status).toBe(200);

    const res2 = await fetch(`${baseUrl}/api/profile`);
    expect(res2.status).toBe(200);
    const body = (await res2.json()) as { profile: UserProfileData };
    expect(body.profile.trainingPBs['blind-pov']?.bestTimeSec).toBe(25.0);
  });
});
