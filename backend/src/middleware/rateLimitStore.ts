import Redis from 'ioredis';
import type { Options, Store, ClientRateLimitInfo } from 'express-rate-limit';
import { logger } from '../utils/logger';
import { redisOptions } from '../config/redis';

/**
 * Rate-limit counts kept in Redis, so they hold across restarts and every
 * server instance counts together (in memory, each instance had its own
 * count and a restart wiped them all). A fixed window per key: the first hit
 * starts the clock.
 *
 * While Redis is not connected (the first moments after a start, or an
 * outage) the counts go to a per-process window in memory instead, so the
 * limits apply from the very first request (load test 2026-12-10: the first
 * requests after each start passed unlimited, 20 of 20 sign-in tries on one
 * mailbox). The server also waits for the connection before it listens
 * (`rateLimitStoreReady`, server.ts). Only a Redis error in the middle of a
 * call still lets that request through (passOnStoreError).
 */

let client: Redis | null = null;

function redis(): Redis {
  if (!client) {
    client = new Redis(redisOptions({ enableOfflineQueue: false, maxRetriesPerRequest: 1, lazyConnect: false }));
    client.on('error', (e: Error) => logger.debug('Rate limit store: Redis unavailable', { error: e.message }));
  }
  return client;
}

/** Connects the store's client and waits (at most `timeoutMs`) until it is ready; false when it is not, the memory windows then count. */
export async function rateLimitStoreReady(timeoutMs = 5000): Promise<boolean> {
  const c = redis();
  if (c.status === 'ready') return true;
  return new Promise((resolve) => {
    const done = (ok: boolean) => { clearTimeout(timer); c.off('ready', onReady); resolve(ok); };
    const onReady = () => done(true);
    const timer = setTimeout(() => done(false), timeoutMs);
    c.once('ready', onReady);
  });
}

/** Fixed windows in this process, used only while Redis is not connected. */
const local = new Map<string, { count: number; resetAt: number }>();
const LOCAL_MAX_KEYS = 50_000;

function localHit(key: string, windowMs: number, now = Date.now()): { count: number; ttlMs: number } {
  let w = local.get(key);
  if (!w || w.resetAt <= now) {
    if (local.size >= LOCAL_MAX_KEYS) for (const [k, v] of local) if (v.resetAt <= now) local.delete(k);
    // Still full of live windows: drop the oldest entry rather than grow without bound.
    if (local.size >= LOCAL_MAX_KEYS) local.delete(local.keys().next().value as string);
    w = { count: 0, resetAt: now + windowMs };
    local.set(key, w);
  }
  w.count++;
  return { count: w.count, ttlMs: w.resetAt - now };
}

const usable = (): boolean => redis().status === 'ready';

const HIT = `
local n = redis.call('INCR', KEYS[1])
if n == 1 then redis.call('PEXPIRE', KEYS[1], ARGV[1]) end
return { n, redis.call('PTTL', KEYS[1]) }
`;

/** One hit on a fixed window in Redis (in memory while Redis is not connected): the count so far and the milliseconds left. */
export async function redisWindowHit(key: string, windowMs: number): Promise<{ count: number; ttlMs: number }> {
  if (!usable()) return localHit(key, windowMs);
  const [count, ttl] = (await redis().eval(HIT, 1, key, String(windowMs))) as [number, number];
  // Hits counted here before Redis answered still count until their window ends.
  return { count: count + localCount(key), ttlMs: ttl > 0 ? ttl : windowMs };
}

const RESERVE = `
for i = 1, #KEYS do
  local n = tonumber(redis.call('GET', KEYS[i]) or '0')
  if n >= tonumber(ARGV[i]) then return i end
end
for i = 1, #KEYS do
  redis.call('INCR', KEYS[i])
  if redis.call('PTTL', KEYS[i]) < 0 then redis.call('PEXPIRE', KEYS[i], ARGV[#KEYS + 1]) end
end
return 0
`;

const RELEASE = `
for i = 1, #KEYS do
  local n = tonumber(redis.call('GET', KEYS[i]) or '0')
  if n > 0 then redis.call('DECR', KEYS[i]) end
end
return 0
`;

/**
 * Atomically takes one unit on every key of a fixed window, but only when
 * each is under its limit: 0 = taken, i = the i-th key (1-based) was full and
 * nothing was taken. Redis only: throws when Redis is not ready (callers that
 * must fail closed rely on it; there is no memory fallback).
 */
export async function reserveWindows(keys: string[], limits: number[], windowMs: number): Promise<number> {
  if (!usable()) throw new Error('Redis not ready');
  return Number(await redis().eval(RESERVE, keys.length, ...keys, ...limits.map(String), String(windowMs)));
}

/** Gives back one unit on every key (never below zero). Throws when Redis is not ready. */
export async function releaseWindows(keys: string[]): Promise<void> {
  if (!usable()) throw new Error('Redis not ready');
  await redis().eval(RELEASE, keys.length, ...keys);
}

/** SET NX with a lifetime: true for the first caller only (Redis only, throws when not ready). */
export async function claimOnce(key: string, ttlMs: number): Promise<boolean> {
  if (!usable()) throw new Error('Redis not ready');
  return (await redis().set(key, '1', 'PX', ttlMs, 'NX')) === 'OK';
}

function localCount(key: string, now = Date.now()): number {
  const w = local.get(key);
  if (!w) return 0;
  if (w.resetAt > now) return w.count;
  local.delete(key);
  return 0;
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
    const { count, ttlMs } = await redisWindowHit(this.prefix + key, this.windowMs);
    return { totalHits: count, resetTime: new Date(Date.now() + ttlMs) };
  }

  async decrement(key: string): Promise<void> {
    const w = local.get(this.prefix + key);
    if (w && w.count > 0) w.count--;
    if (usable()) await redis().decr(this.prefix + key);
  }

  async resetKey(key: string): Promise<void> {
    local.delete(this.prefix + key);
    if (usable()) await redis().del(this.prefix + key);
  }
}
