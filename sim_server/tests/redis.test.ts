import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { UserStore } from '../src/auth.js';
import {
  createLoginRateLimiter,
  getRedis,
  getUpstashKeyPrefix,
  isUpstashConfigured,
  resetRedisClientForTests,
  type LoginRateLimiter,
  type RedisKvStore,
} from '../src/lib/redis.js';
import { SimServer } from '../src/server.js';

const tempDirs: string[] = [];
const activeServers: SimServer[] = [];

function makeTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'frc-sim-redis-test-'));
  tempDirs.push(dir);
  return dir;
}

class MemoryRedisStore implements RedisKvStore {
  public readonly data = new Map<string, unknown>();

  async get<T = unknown>(key: string): Promise<T | null> {
    if (!this.data.has(key)) return null;
    // Deep-clone to mimic Upstash REST JSON serialization/deserialization
    return JSON.parse(JSON.stringify(this.data.get(key))) as T;
  }

  async set(key: string, value: unknown): Promise<'OK'> {
    this.data.set(key, JSON.parse(JSON.stringify(value)));
    return 'OK';
  }
}

const ENV_KEYS = [
  'UPSTASH_REDIS_REST_URL',
  'UPSTASH_REDIS_REST_TOKEN',
  'KV_REST_API_URL',
  'KV_REST_API_TOKEN',
  'UPSTASH_REDIS_KEY_PREFIX',
] as const;

const savedEnv: Partial<Record<(typeof ENV_KEYS)[number], string | undefined>> = {};
for (const key of ENV_KEYS) {
  savedEnv[key] = process.env[key];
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
  for (const key of ENV_KEYS) {
    if (savedEnv[key] === undefined) {
      delete process.env[key];
    } else {
      process.env[key] = savedEnv[key];
    }
  }
  resetRedisClientForTests();
  vi.restoreAllMocks();
});

describe('Upstash Redis helper & configuration detection', () => {
  it('detects Upstash configuration from UPSTASH_REDIS_REST_* and KV_REST_API_* fallbacks', () => {
    expect(isUpstashConfigured({})).toBe(false);
    expect(
      isUpstashConfigured({
        UPSTASH_REDIS_REST_URL: 'https://example.upstash.io',
        UPSTASH_REDIS_REST_TOKEN: '   ',
      }),
    ).toBe(false);
    expect(
      isUpstashConfigured({
        UPSTASH_REDIS_REST_URL: 'https://example.upstash.io',
        UPSTASH_REDIS_REST_TOKEN: 'test-token',
      }),
    ).toBe(true);
    expect(
      isUpstashConfigured({
        KV_REST_API_URL: 'https://kv.example.upstash.io',
        KV_REST_API_TOKEN: 'kv-token',
      }),
    ).toBe(true);
  });

  it('returns null from getRedis() when env vars are unset and creates client + ratelimiter when set', () => {
    delete process.env.UPSTASH_REDIS_REST_URL;
    delete process.env.UPSTASH_REDIS_REST_TOKEN;
    delete process.env.KV_REST_API_URL;
    delete process.env.KV_REST_API_TOKEN;
    resetRedisClientForTests();

    expect(getRedis()).toBeNull();
    expect(getUpstashKeyPrefix({})).toBe('frc_sim');
    expect(getUpstashKeyPrefix({ UPSTASH_REDIS_KEY_PREFIX: ' team9721 ' })).toBe('team9721');

    process.env.UPSTASH_REDIS_REST_URL = 'https://unit-test.upstash.io';
    process.env.UPSTASH_REDIS_REST_TOKEN = 'unit-test-token';
    resetRedisClientForTests();

    const redis = getRedis();
    expect(redis).not.toBeNull();
    expect(getRedis()).toBe(redis); // singleton cached

    const limiter = createLoginRateLimiter(redis!, { prefix: 'unit_test' });
    expect(typeof limiter.limit).toBe('function');
  });
});

describe('UserStore — Upstash Redis hydration across ephemeral disk wipes', () => {
  it('retains seeded admin, created student, and valid sessions across a full local disk wipe while pruning expired/disabled sessions', async () => {
    const mockRedis = new MemoryRedisStore();
    const dir1 = makeTempDir();

    // 1. Initial boot with empty disk + empty Redis seeds admin & writes to Redis
    const store1 = new UserStore({
      dataDir: dir1,
      adminUsername: 'admin',
      adminPassword: 'BootstrapPassword9721!',
      redis: mockRedis,
      keyPrefix: 'test_sim',
    });
    expect(store1.isRemoteStorageEnabled()).toBe(true);
    await store1.hydrateFromRedis();
    expect(store1.needsSetup()).toBe(false);
    expect(store1.countUsers()).toBe(1);

    // 2. Admin creates two students; both log in; second student is later disabled
    const student = store1.createUserByAdmin({
      username: 'driver42',
      displayName: 'Driver 42',
      password: 'DriverPassword42!',
      role: 'player',
    });
    const disabledStudent = store1.createUserByAdmin({
      username: 'former_driver',
      displayName: 'Former Driver',
      password: 'FormerPassword1!',
      role: 'player',
    });

    const studentLogin = store1.login('driver42', 'DriverPassword42!', '198.51.100.10');
    const disabledLogin = store1.login('former_driver', 'FormerPassword1!', '198.51.100.11');
    store1.updateUserByAdmin(disabledStudent.id, { enabled: false });
    await store1.flushRemoteWrites();

    // Inject an expired session and a stale session for the disabled user directly into Redis
    const persistedSessions = (await mockRedis.get<{ version: 1; sessions: Array<Record<string, unknown>> }>(
      'test_sim:sessions:v1',
    ))!;
    persistedSessions.sessions.push(
      {
        token: 'expired-token-1234567890abcdef',
        userId: student.id,
        createdAtMs: Date.now() - 10_000,
        expiresAtMs: Date.now() - 1000,
      },
      {
        token: disabledLogin.session.token,
        userId: disabledStudent.id,
        createdAtMs: Date.now() - 1000,
        expiresAtMs: Date.now() + 60_000,
      },
    );
    await mockRedis.set('test_sim:sessions:v1', persistedSessions);

    // 3. Simulate Render Free ephemeral disk wipe: brand new empty dataDir with same Redis store
    const dir2 = makeTempDir();
    const store2 = new UserStore({
      dataDir: dir2,
      adminUsername: 'admin',
      adminPassword: 'BootstrapPassword9721!',
      redis: mockRedis,
      keyPrefix: 'test_sim',
    });
    await store2.hydrateFromRedis();

    // All 3 accounts survive the disk wipe (and admin was NOT overwritten!)
    expect(store2.listUsers().map((u) => u.username)).toEqual(['admin', 'driver42', 'former_driver']);
    // Valid student session survives the disk wipe!
    expect(store2.authenticateToken(studentLogin.session.token)?.username).toBe('driver42');
    // Expired and disabled sessions were pruned on hydration!
    expect(store2.authenticateToken('expired-token-1234567890abcdef')).toBeNull();
    expect(store2.authenticateToken(disabledLogin.session.token)).toBeNull();
    // Both admin and student can still log in cleanly
    expect(store2.login('admin', 'BootstrapPassword9721!', '198.51.100.20').user.role).toBe('admin');
    expect(store2.login('driver42', 'DriverPassword42!', '198.51.100.21').user.username).toBe('driver42');
  });

  it('falls back to local disk without crashing when Redis throws transient errors', async () => {
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const failingRedis: RedisKvStore = {
      async get() {
        throw new Error('simulated upstash network error');
      },
      async set() {
        throw new Error('simulated upstash write error');
      },
    };

    const dir = makeTempDir();
    const store = new UserStore({
      dataDir: dir,
      adminUsername: 'admin',
      adminPassword: 'FallbackPassword1!',
      redis: failingRedis,
    });
    await store.hydrateFromRedis();
    expect(store.countUsers()).toBe(1);
    expect(store.login('admin', 'FallbackPassword1!', '127.0.0.1').user.username).toBe('admin');
    await store.flushRemoteWrites();
    expect(consoleSpy).toHaveBeenCalled();
  });
});

describe('SimServer — Distributed login rate limiting via Upstash Ratelimit', () => {
  it('returns 429 RATE_LIMITED when distributed limiter rejects and falls back gracefully on transient limiter error', async () => {
    const mockRedis = new MemoryRedisStore();
    const hitsByIp = new Map<string, number>();
    let shouldThrowError = false;

    const mockLimiter: LoginRateLimiter = {
      async limit(identifier: string) {
        if (shouldThrowError) {
          throw new Error('simulated redis timeout');
        }
        const count = (hitsByIp.get(identifier) ?? 0) + 1;
        hitsByIp.set(identifier, count);
        return {
          success: count <= 2,
          limit: 2,
          remaining: Math.max(0, 2 - count),
          reset: Date.now() + 60_000,
        };
      },
    };

    const dataDir = makeTempDir();
    const server = new SimServer({
      host: '127.0.0.1',
      port: 0,
      dataDir,
      authEnabled: true,
      adminUsername: 'admin',
      adminPassword: 'ServerPassword9721!',
      redis: mockRedis,
      redisKeyPrefix: 'ratelimit_test',
      loginRateLimiter: mockLimiter,
    });
    activeServers.push(server);
    expect(server.storageBackend).toBe('upstash-redis+disk');

    const { port } = await server.start();
    const baseUrl = `http://127.0.0.1:${port}`;

    // First 2 attempts from IP A pass distributed limiter (200 OK)
    for (let i = 0; i < 2; i++) {
      const res = await fetch(`${baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Forwarded-For': '203.0.113.5',
        },
        body: JSON.stringify({ username: 'admin', password: 'ServerPassword9721!' }),
      });
      expect(res.status).toBe(200);
    }

    // 3rd attempt from IP A is rejected by distributed limiter with 429 RATE_LIMITED
    const blockedRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Forwarded-For': '203.0.113.5',
      },
      body: JSON.stringify({ username: 'admin', password: 'ServerPassword9721!' }),
    });
    expect(blockedRes.status).toBe(429);
    const blockedBody = (await blockedRes.json()) as { code: string };
    expect(blockedBody.code).toBe('RATE_LIMITED');

    // Different IP still succeeds
    const otherIpRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Forwarded-For': '203.0.113.6',
      },
      body: JSON.stringify({ username: 'admin', password: 'ServerPassword9721!' }),
    });
    expect(otherIpRes.status).toBe(200);

    // Transient Redis timeout falls back gracefully without 500
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    shouldThrowError = true;
    const fallbackRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Forwarded-For': '203.0.113.7',
      },
      body: JSON.stringify({ username: 'admin', password: 'ServerPassword9721!' }),
    });
    expect(fallbackRes.status).toBe(200);
    expect(consoleSpy).toHaveBeenCalled();
  });
});
