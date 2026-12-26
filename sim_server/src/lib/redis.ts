import { Ratelimit } from '@upstash/ratelimit';
import { Redis } from '@upstash/redis';

export const DEFAULT_UPSTASH_KEY_PREFIX = 'frc_sim';

/**
 * Minimal key-value store interface satisfied by `@upstash/redis`'s `Redis`
 * client, allowing deterministic unit tests with an in-memory mock store
 * without making network calls.
 */
export interface RedisKvStore {
  get<T = unknown>(key: string): Promise<T | null>;
  set(key: string, value: unknown): Promise<unknown>;
}

export interface LoginRateLimitResult {
  success: boolean;
  limit?: number;
  remaining?: number;
  reset?: number;
  reason?: string;
}

export interface LoginRateLimiter {
  limit(identifier: string): Promise<LoginRateLimitResult>;
}

let cachedRedis: Redis | null | undefined;

function nonEmpty(value: string | undefined): boolean {
  return typeof value === 'string' && value.trim().length > 0;
}

/**
 * Returns true when Upstash Redis REST credentials are configured via either
 * the standard `UPSTASH_REDIS_REST_*` variables or the `KV_REST_API_*`
 * fallback variables supported by `Redis.fromEnv()`.
 */
export function isUpstashConfigured(env: NodeJS.ProcessEnv = process.env): boolean {
  const hasUpstash = nonEmpty(env.UPSTASH_REDIS_REST_URL) && nonEmpty(env.UPSTASH_REDIS_REST_TOKEN);
  const hasKvFallback = nonEmpty(env.KV_REST_API_URL) && nonEmpty(env.KV_REST_API_TOKEN);
  return hasUpstash || hasKvFallback;
}

export function getUpstashKeyPrefix(env: NodeJS.ProcessEnv = process.env): string {
  const raw = env.UPSTASH_REDIS_KEY_PREFIX?.trim();
  return raw && raw.length > 0 ? raw : DEFAULT_UPSTASH_KEY_PREFIX;
}

/**
 * Lazily creates and caches an Upstash Redis REST client from environment
 * variables when configured, or returns `null` when running in local-disk-only
 * mode.
 */
export function getRedis(): Redis | null {
  if (cachedRedis !== undefined) {
    return cachedRedis;
  }
  if (!isUpstashConfigured(process.env)) {
    cachedRedis = null;
    return null;
  }
  cachedRedis = Redis.fromEnv();
  return cachedRedis;
}

/**
 * Clears the cached Redis client singleton (for unit tests).
 */
export function resetRedisClientForTests(): void {
  cachedRedis = undefined;
}

/**
 * Creates a distributed sliding-window login rate limiter backed by Upstash
 * Redis with an in-process ephemeral cache to short-circuit blocked IPs.
 */
export function createLoginRateLimiter(
  redis: Redis,
  options?: {
    prefix?: string;
    maxRequests?: number;
    window?: Parameters<typeof Ratelimit.slidingWindow>[1];
    timeoutMs?: number;
  },
): Ratelimit {
  const prefix = options?.prefix?.trim() || getUpstashKeyPrefix();
  const maxRequests = options?.maxRequests ?? 10;
  const window = options?.window ?? '15 m';
  const timeout = options?.timeoutMs ?? 3000;

  return new Ratelimit({
    redis,
    limiter: Ratelimit.slidingWindow(maxRequests, window),
    prefix: `${prefix}:ratelimit:login`,
    ephemeralCache: new Map<string, number>(),
    timeout,
  });
}
