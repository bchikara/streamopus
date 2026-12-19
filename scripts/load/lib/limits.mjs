// Test-only: clears the API's rate-limit counters (rl:* keys) in a test stack's
// own Redis, so a load run can measure capacity past the per-person limits.
// The limits stay in force in the API; only the counters are emptied. Opt-in
// with LOAD_RESET_LIMITS_REDIS=redis://<host>:<port>, which must pass the same
// host guard as TARGET (loopback needs LOAD_ALLOW_LOCAL=1). Never point it at
// a shared or production Redis. The scripts report every 429 they saw first.
import { Redis } from 'ioredis';
import { checkAddress } from './guard.mjs';
import { strEnv } from './runner.mjs';

const PREFIX = 'rl:';

/** True when LOAD_RESET_LIMITS_REDIS is set (and allowed). */
export function resetEnabled() {
  return Boolean(strEnv('LOAD_RESET_LIMITS_REDIS'));
}

/**
 * Deletes every rl:* key. Returns how many went (0 when not switched on).
 * @returns {Promise<number>}
 */
export async function clearRateLimits() {
  const url = strEnv('LOAD_RESET_LIMITS_REDIS');
  if (!url) return 0;
  const ok = checkAddress(url, process.env, { name: 'LOAD_RESET_LIMITS_REDIS', protocols: ['redis:', 'rediss:'] });
  if (!ok.ok) throw new Error(ok.reason);
  const redis = new Redis(url, { lazyConnect: true, maxRetriesPerRequest: 1, enableOfflineQueue: false });
  await redis.connect();
  try {
    let cursor = '0';
    let gone = 0;
    do {
      const [next, keys] = await redis.scan(cursor, 'MATCH', `${PREFIX}*`, 'COUNT', 500);
      cursor = next;
      if (keys.length) gone += await redis.del(...keys);
    } while (cursor !== '0');
    return gone;
  } finally {
    redis.disconnect();
  }
}
