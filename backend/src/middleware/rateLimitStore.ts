import Redis from 'ioredis';
import type { Options, Store, ClientRateLimitInfo } from 'express-rate-limit';
import { env } from '../config/env';
import { logger } from '../utils/logger';

/**
 * Rate-limit counts kept in Redis, so they hold across restarts and every
 * server instance counts together (in memory, each instance had its own
 * count and a restart wiped them all). A fixed window per key: the first hit
 * starts the clock. If Redis is unreachable the limiter lets requests
 * through rather than locking everyone out (passOnStoreError).
 */

let client: Redis | null = null;

function redis(): Redis {
  if (!client) {
    client = new Redis({ host: env.REDIS_HOST, port: env.REDIS_PORT, enableOfflineQueue: false, maxRetriesPerRequest: 1, lazyConnect: false });
    client.on('error', (e: Error) => logger.debug('Rate limit store: Redis unavailable', { error: e.message }));
  }
  return client;
}

const HIT = `
local n = redis.call('INCR', KEYS[1])
if n == 1 then redis.call('PEXPIRE', KEYS[1], ARGV[1]) end
return { n, redis.call('PTTL', KEYS[1]) }
`;

/** One hit on a fixed window in Redis: the count so far and the milliseconds left. Throws when Redis is down. */
export async function redisWindowHit(key: string, windowMs: number): Promise<{ count: number; ttlMs: number }> {
  const [count, ttl] = (await redis().eval(HIT, 1, key, String(windowMs))) as [number, number];
  return { count, ttlMs: ttl > 0 ? ttl : windowMs };
}

export class RedisRateLimitStore implements Store {
  localKeys = false;
  prefix: string;
  private windowMs = 60_000;

  constructor(name: string) {
    this.prefix = `rl:${name}:`;
  }

  init(options: Options): void {
    this.windowMs = options.windowMs;
  }

  async increment(key: string): Promise<ClientRateLimitInfo> {
    const [totalHits, ttl] = (await redis().eval(HIT, 1, this.prefix + key, String(this.windowMs))) as [number, number];
    return { totalHits, resetTime: new Date(Date.now() + (ttl > 0 ? ttl : this.windowMs)) };
  }

  async decrement(key: string): Promise<void> {
    await redis().decr(this.prefix + key);
  }

  async resetKey(key: string): Promise<void> {
    await redis().del(this.prefix + key);
  }
}
