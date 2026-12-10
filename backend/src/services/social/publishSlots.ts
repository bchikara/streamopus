import { randomUUID } from 'crypto';
import Redis from 'ioredis';
import { env } from '../../config/env';
import { redisOptions } from '../../config/redis';
import { logger } from '../../utils/logger';

/**
 * Upload slots across every publishing worker (load test 2026-12-10: the
 * queue ran 2 posts at a time; SOCIAL_PUBLISH_CONCURRENCY raised it, so the
 * platforms' own limits are kept here instead of by a small queue):
 * - one upload per connected account at a time, so the count-then-post caps
 *   (YouTube's project quota, Instagram's 50 and Facebook's 30 a day, TikTok's
 *   daily cap in tiktokQuota.ts, TikTok's per-token rate) never race;
 * - at most `cap` uploads per platform at once (PlatformAdapter.maxParallelUploads).
 * A slot is a Redis lease renewed while the upload runs, so a crashed worker
 * frees it within LEASE_MS. A turn that finds no slot comes back in a few
 * seconds (runPost.ts). Redis unreachable: the upload goes ahead, as before.
 */

export const DEFAULT_PLATFORM_UPLOADS = 16;
const LEASE_MS = 120_000;

export interface UploadSlot { release(): Promise<void> }

// KEYS: platform zset, account key. ARGV: token, now, lease ms, cap. 1 = taken, 0 = account busy, -1 = platform full.
const TAKE = `
redis.call('ZREMRANGEBYSCORE', KEYS[1], '-inf', ARGV[2])
if redis.call('EXISTS', KEYS[2]) == 1 then return 0 end
if redis.call('ZCARD', KEYS[1]) >= tonumber(ARGV[4]) then return -1 end
redis.call('ZADD', KEYS[1], tonumber(ARGV[2]) + tonumber(ARGV[3]), ARGV[1])
redis.call('PEXPIRE', KEYS[1], ARGV[3])
redis.call('SET', KEYS[2], ARGV[1], 'PX', ARGV[3])
return 1
`;
// Renew (ARGV[4] = '1') or release ('0') only what this token holds.
const HOLD = `
if ARGV[4] == '1' then
  if redis.call('ZSCORE', KEYS[1], ARGV[1]) then redis.call('ZADD', KEYS[1], 'XX', tonumber(ARGV[2]) + tonumber(ARGV[3]), ARGV[1]); redis.call('PEXPIRE', KEYS[1], ARGV[3]) end
  if redis.call('GET', KEYS[2]) == ARGV[1] then redis.call('PEXPIRE', KEYS[2], ARGV[3]) end
else
  redis.call('ZREM', KEYS[1], ARGV[1])
  if redis.call('GET', KEYS[2]) == ARGV[1] then redis.call('DEL', KEYS[2]) end
end
return 1
`;

let client: Redis | null = null;
function redis(): Redis {
  if (!client) {
    client = new Redis(redisOptions({ maxRetriesPerRequest: 1 }));
    client.on('error', (e: Error) => logger.debug('Publish slots: Redis unavailable', { error: e.message }));
  }
  return client;
}

const keys = (platform: string, accountId: string): [string, string] => [
  `${env.SOCIAL_QUEUE_PREFIX}:pubslot:p:${platform}`,
  `${env.SOCIAL_QUEUE_PREFIX}:pubslot:a:${accountId}`,
];

const NONE: UploadSlot = { release: async () => undefined };

/**
 * A slot for one upload to `platform` from `accountId`, or null when the
 * account is already uploading or the platform is at its cap.
 */
export async function takeUploadSlot(platform: string, accountId: string, cap = DEFAULT_PLATFORM_UPLOADS): Promise<UploadSlot | null> {
  const k = keys(platform, accountId);
  const token = randomUUID();
  let got: number;
  try {
    got = Number(await redis().eval(TAKE, 2, ...k, token, String(Date.now()), String(LEASE_MS), String(Math.max(1, cap))));
  } catch (e) {
    logger.warn('Publish slots unavailable; uploading without one', { platform, error: (e as Error).message });
    return NONE;
  }
  if (got !== 1) return null;
  const hold = (renew: boolean) => redis().eval(HOLD, 2, ...k, token, String(Date.now()), String(LEASE_MS), renew ? '1' : '0');
  const timer = setInterval(() => { hold(true).catch(() => undefined); }, LEASE_MS / 3);
  timer.unref();
  return {
    release: async () => {
      clearInterval(timer);
      await hold(false).catch((e: Error) => logger.warn('Publish slot release failed (it expires by itself)', { platform, error: e.message }));
    },
  };
}

/** How long a turn that found no slot waits before it asks again: 3 to 6 s, spread so waiting turns do not come back together. */
export const slotRetryMs = (): number => 3000 + Math.floor(Math.random() * 3000);
