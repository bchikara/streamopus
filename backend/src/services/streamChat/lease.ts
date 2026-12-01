import { randomUUID } from 'node:crypto';
import Redis from 'ioredis';
import { env } from '../../config/env';
import { logger } from '../../utils/logger';

/**
 * Who reads a session's platform chat when several backend instances serve
 * the studio: one leader per session, holding a Redis key with a TTL
 * (`streamchat:lead:<sessionId>` = this instance's id). Only the leader runs
 * the adapters (the YouTube poller, the Twitch socket), so two servers never
 * both spend YouTube quota on the same chat. The leader renews the key every
 * RENEW_MS; if it dies the key runs out after TTL_MS and another instance
 * with crew watching takes over. Claim and renew are one atomic script
 * (set if absent, or extend if it is already ours); release deletes only
 * our own key. If Redis cannot be reached the instance acts as the leader:
 * the studio keeps working on one server, as before.
 */

export const LEASE_TTL_MS = 30_000;
export const RENEW_MS = 10_000;

export interface LeaseStore {
  /** Takes the key, or extends it when it is already ours. True when we hold it afterwards. */
  claim(key: string, owner: string, ttlMs: number): Promise<boolean>;
  /** Lets go of the key if it is ours. */
  release(key: string, owner: string): Promise<void>;
  /** Marks a key as present for a while (crew watching on another instance). */
  touch(key: string, ttlMs: number): Promise<void>;
  exists(key: string): Promise<boolean>;
}

/** This process's id in leases: stable for its lifetime. */
export const INSTANCE_ID = `${process.pid}-${randomUUID().slice(0, 8)}`;

const CLAIM = `
local cur = redis.call('GET', KEYS[1])
if cur == ARGV[1] then redis.call('PEXPIRE', KEYS[1], ARGV[2]) return 1 end
if cur then return 0 end
redis.call('SET', KEYS[1], ARGV[1], 'PX', ARGV[2])
return 1`;
const RELEASE = `if redis.call('GET', KEYS[1]) == ARGV[1] then return redis.call('DEL', KEYS[1]) end return 0`;

/** The Redis store; `client` is passed in the checks (a throwaway redis-server). */
export function redisLeaseStore(client?: Redis): LeaseStore {
  let c = client ?? null;
  const redis = (): Redis => {
    if (!c) {
      c = new Redis({ host: env.REDIS_HOST, port: env.REDIS_PORT, enableOfflineQueue: false, maxRetriesPerRequest: 1, lazyConnect: false });
      c.on('error', (e: Error) => logger.debug('Stream chat lease: Redis unavailable', { error: e.message }));
    }
    return c;
  };
  const ready = async (): Promise<Redis> => {
    const r = redis();
    if (r.status === 'ready') return r;
    await new Promise<void>((resolve) => {
      const t = setTimeout(done, 1000);
      function done(): void { clearTimeout(t); r.off('ready', done); resolve(); }
      r.once('ready', done);
    });
    return r;
  };
  return {
    async claim(key, owner, ttlMs) {
      try {
        return (await (await ready()).eval(CLAIM, 1, key, owner, String(ttlMs))) === 1;
      } catch (error) {
        // No Redis: one server, so this one leads (the behaviour before leases).
        logger.warn('Stream chat lease: Redis failed, leading locally', { key, error: (error as Error).message });
        return true;
      }
    },
    async release(key, owner) {
      try { await (await ready()).eval(RELEASE, 1, key, owner); } catch (error) { logger.debug('Stream chat lease not released', { key, error: (error as Error).message }); }
    },
    async touch(key, ttlMs) {
      try { await (await ready()).set(key, '1', 'PX', ttlMs); } catch (error) { logger.debug('Stream chat watch mark not set', { key, error: (error as Error).message }); }
    },
    async exists(key) {
      try { return (await (await ready()).exists(key)) === 1; } catch { return false; }
    },
  };
}

/** In-process store with expiry: one instance (and the checks). */
export function memoryLeaseStore(now: () => number = Date.now): LeaseStore {
  const keys = new Map<string, { owner: string; until: number }>();
  const live = (key: string) => { const k = keys.get(key); if (k && k.until <= now()) { keys.delete(key); return undefined; } return k; };
  return {
    async claim(key, owner, ttlMs) {
      const cur = live(key);
      if (cur && cur.owner !== owner) return false;
      keys.set(key, { owner, until: now() + ttlMs });
      return true;
    },
    async release(key, owner) { if (live(key)?.owner === owner) keys.delete(key); },
    async touch(key, ttlMs) { keys.set(key, { owner: '1', until: now() + ttlMs }); },
    async exists(key) { return Boolean(live(key)); },
  };
}

export const leadKey = (sessionId: string): string => `streamchat:lead:${sessionId}`;
export const watchKey = (sessionId: string): string => `streamchat:watching:${sessionId}`;
