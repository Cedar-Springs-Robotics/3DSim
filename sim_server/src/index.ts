import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createLoginRateLimiter, getRedis, getUpstashKeyPrefix } from './lib/redis.js';
import { SimServer } from './server.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const defaultStaticDir = path.resolve(__dirname, '../../web_sim/dist');
const defaultDataDir = path.resolve(__dirname, '../data');

const host = process.env.SIM_SERVER_HOST || '127.0.0.1';
const port = Number(process.env.PORT || process.env.SIM_SERVER_PORT || 8080);
const dataDir = process.env.SIM_DATA_DIR || defaultDataDir;
const staticDir = process.env.STATIC_DIR || defaultStaticDir;
const authEnabled = (process.env.AUTH_ENABLED ?? 'true').toLowerCase() !== 'false';
const adminUsername = process.env.ADMIN_USERNAME || 'admin';
const adminPassword = process.env.ADMIN_PASSWORD || undefined;
const nt4UpstreamUrl = process.env.NT4_UPSTREAM_URL || undefined;
const corsAllowedOrigins = (process.env.CORS_ALLOWED_ORIGINS || '')
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean);
const rawMode = (process.env.DEFAULT_SESSION_MODE || 'solo').toLowerCase();
const defaultSessionMode =
  rawMode === 'multiplayer' || rawMode === 'nt4' ? rawMode : 'solo';

if (!Number.isInteger(port) || port < 1 || port > 65535) {
  console.error(`[sim_server] Invalid port: ${port}`);
  process.exit(1);
}

const redis = getRedis();
const redisKeyPrefix = getUpstashKeyPrefix();
const loginRateLimiter = redis ? createLoginRateLimiter(redis, { prefix: redisKeyPrefix }) : null;

const server = new SimServer({
  host,
  port,
  dataDir,
  staticDir,
  authEnabled,
  adminUsername,
  adminPassword,
  nt4UpstreamUrl,
  corsAllowedOrigins,
  defaultSessionMode,
  redis,
  redisKeyPrefix,
  loginRateLimiter,
});

server
  .start()
  .then((bound) => {
    const setupState = authEnabled
      ? server.auth.needsSetup()
        ? 'first-run setup required'
        : `${server.auth.countUsers()} user(s) loaded`
      : 'auth disabled (guest mode)';
    const rateLimitState = loginRateLimiter ? 'upstash+memory' : 'memory';
    console.log(
      `[sim_server] Listening on http://${bound.host}:${bound.port} (${setupState}, storage=${server.storageBackend}, ratelimit=${rateLimitState}, defaultMode=${defaultSessionMode})`,
    );
  })
  .catch((err) => {
    console.error('[sim_server] Failed to start:', err);
    process.exit(1);
  });

const shutdown = () => {
  void server.close().finally(() => process.exit(0));
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
