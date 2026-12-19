import Redis from 'ioredis';
import { logger } from '../utils/logger';
import { redisOptions } from '../config/redis';

/**
 * Small shared state for live studios (private talks, producer talkback) that
 * must survive a backend restart (nodemon restarts on every save in dev) and
 * be the same on every server instance. Kept in Redis with a TTL so a talk
 * nobody ended still goes away on its own. If Redis cannot be reached the
 * values live in this process's memory instead, so the studio keeps working
 * on one server, as it did before.
 */

export interface StudioStore {
  get(key: string): Promise<string | null>;
  set(key: string, value: string, ttlSeconds: number): Promise<void>;
  del(key: string): Promise<void>;
}

/** The memory copy holds at most this many keys (every write lands in it, Redis up or not). */
export const MEMORY_KEEP = 20_000;

/** Drops expired keys, then the oldest written, down to 90% of MEMORY_KEEP (so a full map is not swept on every write). */
function prune(values: Map<string, { until: number }>, at: number): void {
  for (const [key, hit] of values) if (hit.until <= at) values.delete(key);
  for (const key of values.keys()) {
    if (values.size <= MEMORY_KEEP * 0.9) break;
    values.delete(key);
  }
}

/** In-process store with expiry: the Redis fallback, and the fake the checks use. */
export function memoryStore(now: () => number = Date.now): StudioStore {
  const values = new Map<string, { value: string; until: number }>();
  return {
    async get(key) {
      const hit = values.get(key);
      if (!hit) return null;
      if (hit.until <= now()) { values.delete(key); return null; }
      return hit.value;
    },
    async set(key, value, ttlSeconds) {
      values.delete(key);
      values.set(key, { value, until: now() + ttlSeconds * 1000 });
      if (values.size > MEMORY_KEEP) prune(values, now());
    },
    async del(key) { values.delete(key); },
  };
}

let client: Redis | null = null;

function redis(): Redis {
  if (!client) {
    // No offline queue: a down Redis fails fast and the memory fallback answers instead of a stalled studio.
    client = new Redis(redisOptions({ enableOfflineQueue: false, maxRetriesPerRequest: 1 }));
    client.on('error', (e: Error) => logger.debug('Studio store: Redis unavailable', { error: e.message }));
  }
  return client;
}

/**
 * A connection still opening (the first use after boot) refuses commands
 * without the offline queue; wait for it briefly so the first write does not
 * land only in this process's memory while later reads come from Redis.
 */
let opening: Promise<void> | null = null;
async function ready(): Promise<Redis> {
  const c = redis();
  if (c.status === 'ready' || c.status === 'end') return c;
  // One wait shared by every caller (a stage broadcast makes several reads at once).
  opening ??= new Promise<void>((resolve) => {
    const t = setTimeout(done, 1000);
    function done(): void { clearTimeout(t); c.off('ready', done); opening = null; resolve(); }
    c.once('ready', done);
  });
  await opening;
  return c;
}

function redisStore(): StudioStore {
  const fallback = memoryStore();
  const warn = (op: string, key: string, error: unknown) => logger.warn('Studio store: Redis failed, using memory', { op, key, error: (error as Error).message });
  return {
    async get(key) {
      try { return await (await ready()).get(key); } catch (error) { warn('get', key, error); return fallback.get(key); }
    },
    async set(key, value, ttlSeconds) {
      await fallback.set(key, value, ttlSeconds);
      try { await (await ready()).set(key, value, 'EX', ttlSeconds); } catch (error) { warn('set', key, error); }
    },
    async del(key) {
      await fallback.del(key);
      try { await (await ready()).del(key); } catch (error) { warn('del', key, error); }
    },
  };
}

let active: StudioStore | null = null;

export function studioStore(): StudioStore {
  if (!active) active = redisStore();
  return active;
}

/** Checks swap in a fake store; never called by the app. */
export function setStudioStoreForChecks(store: StudioStore): void {
  active = store;
}

const queues = new Map<string, Promise<unknown>>();

/**
 * Read, change and write one key with no other change from this process in
 * between (two handlers ending talks at once must not lose one). Returns what
 * `change` returned. The value is JSON; `change` returns the next value (or
 * null to delete) and a result.
 */
export function updateJson<T, R>(key: string, ttlSeconds: number, empty: T, change: (cur: T) => { next: T | null; result: R }): Promise<R> {
  const run = async (): Promise<R> => {
    const store = studioStore();
    const raw = await store.get(key);
    let cur = empty;
    if (raw) {
      try { cur = JSON.parse(raw) as T; } catch (error) { logger.warn('Studio store: unreadable value dropped', { key, error: (error as Error).message }); }
    }
    const { next, result } = change(cur);
    if (next === null) await store.del(key);
    else await store.set(key, JSON.stringify(next), ttlSeconds);
    return result;
  };
  const prev = queues.get(key) ?? Promise.resolve();
  const mine = prev.then(run, run);
  const tail = mine.catch(() => undefined);
  queues.set(key, tail);
  void tail.then(() => { if (queues.get(key) === tail) queues.delete(key); });
  return mine;
}

export async function readJson<T>(key: string, empty: T): Promise<T> {
  const raw = await studioStore().get(key);
  if (!raw) return empty;
  try { return JSON.parse(raw) as T; } catch (error) {
    logger.warn('Studio store: unreadable value ignored', { key, error: (error as Error).message });
    return empty;
  }
}
