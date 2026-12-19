// Clears the API's rate-limit counts in a test stack's Redis, so a long
// browser-test shard does not trip limits a real person never reaches (30
// guest joins an hour per link, 60 heavy jobs an hour per account, 10 sign-ups
// an hour, ...). The limits themselves are untouched: production code counts
// exactly as before, this only deletes the counters between spec files.
//
// Opt-in and test-only: nothing happens unless E2E_RESET_RATE_LIMITS=1, which
// CI sets for its throwaway Redis service. Never set it against a shared or
// production Redis.
//
//   E2E_RESET_RATE_LIMITS=1 E2E_REDIS_PORT=6379 node scripts/ci/rate-limits.cjs
const Redis = require('ioredis');

/** Every limiter's key starts with this (backend middleware/rateLimitStore.ts: `rl:${name}:`). */
const RATE_LIMIT_PREFIX = 'rl:';

/** The Redis to clear, or null when resetting is not switched on. */
function resetTarget(env = process.env) {
  if (env.E2E_RESET_RATE_LIMITS !== '1') return null;
  const port = Number(env.E2E_REDIS_PORT ?? '6379');
  if (!Number.isInteger(port) || port <= 0) throw new Error(`E2E_REDIS_PORT is not a port: ${env.E2E_REDIS_PORT}`);
  return { host: env.E2E_REDIS_HOST ?? '127.0.0.1', port };
}

/** Deletes every key under `prefix` (default: all rate-limit counts). Returns how many went. */
async function clearRateLimits(target, prefix = RATE_LIMIT_PREFIX) {
  if (!prefix.startsWith(RATE_LIMIT_PREFIX)) throw new Error(`Refusing to clear keys outside ${RATE_LIMIT_PREFIX}*: ${prefix}`);
  const redis = new Redis({ host: target.host, port: target.port, lazyConnect: true, maxRetriesPerRequest: 1, enableOfflineQueue: false });
  await redis.connect();
  try {
    let cursor = '0';
    let gone = 0;
    do {
      const [next, keys] = await redis.scan(cursor, 'MATCH', `${prefix}*`, 'COUNT', 500);
      cursor = next;
      if (keys.length) gone += await redis.del(...keys);
    } while (cursor !== '0');
    return gone;
  } finally {
    redis.disconnect();
  }
}

module.exports = { RATE_LIMIT_PREFIX, resetTarget, clearRateLimits };

if (require.main === module) {
  const target = resetTarget();
  if (!target) process.stdout.write('E2E_RESET_RATE_LIMITS is not 1: nothing cleared\n');
  else {
    clearRateLimits(target)
      .then((gone) => process.stdout.write(`Cleared ${gone} rate-limit counts on ${target.host}:${target.port}\n`))
      .catch((e) => { process.stderr.write(`${e.message}\n`); process.exit(1); });
  }
}
