import { createHash } from 'crypto';
import Redis from 'ioredis';
import { env } from '../../config/env';
import { logger } from '../../utils/logger';

/**
 * Who is watching on Cue's own pages right now (tracker ana-live-viewers):
 * the registrant watch page and the private test stream player each ping
 * about every 30 s while open; a viewer counts as watching for PRESENT_MS
 * after their last ping. Kept in Redis so every server instance counts
 * together, and only as a one-way hash of the viewer (registrant or account
 * id salted with the session id): no name, address or IP. The keys expire on
 * their own a few hours after the last ping and the collector deletes them
 * when the stream's recap is saved.
 */

export const PRESENT_MS = 75_000;
const KEY_TTL_SEC = 6 * 3600;

export interface PresenceStore {
  note(sessionId: string, dest: string, viewer: string, at: number): Promise<void>;
  /** Viewers seen in the last PRESENT_MS. */
  count(sessionId: string, dest: string, now: number): Promise<number>;
  /** Distinct viewers seen since the last `clear`. */
  unique(sessionId: string, dest: string): Promise<number>;
  clear(sessionId: string, dest: string): Promise<void>;
}

/** The stored form of a viewer: never the id itself. */
export const viewerHash = (sessionId: string, viewer: string): string =>
  createHash('sha256').update(`${sessionId}:${viewer}`).digest('hex').slice(0, 24);

const liveKey = (s: string, d: string) => `viewers:${s}:${d}:live`;
const seenKey = (s: string, d: string) => `viewers:${s}:${d}:seen`;

let client: Redis | null = null;
function redis(): Redis {
  if (!client) {
    client = new Redis({ host: env.REDIS_HOST, port: env.REDIS_PORT, enableOfflineQueue: false, maxRetriesPerRequest: 1 });
    client.on('error', (e: Error) => logger.debug('Viewer presence: Redis unavailable', { error: e.message }));
  }
  return client;
}

export const redisPresence: PresenceStore = {
  async note(sessionId, dest, viewer, at) {
    const h = viewerHash(sessionId, viewer);
    await redis().multi()
      .zadd(liveKey(sessionId, dest), at, h).expire(liveKey(sessionId, dest), KEY_TTL_SEC)
      .sadd(seenKey(sessionId, dest), h).expire(seenKey(sessionId, dest), KEY_TTL_SEC)
      .exec();
  },
  async count(sessionId, dest, now) {
    const k = liveKey(sessionId, dest);
    await redis().zremrangebyscore(k, 0, now - PRESENT_MS);
    return redis().zcard(k);
  },
  unique: (sessionId, dest) => redis().scard(seenKey(sessionId, dest)),
  async clear(sessionId, dest) { await redis().del(liveKey(sessionId, dest), seenKey(sessionId, dest)); },
};

/** In-process store for checks. */
export function memoryPresence(): PresenceStore {
  const live = new Map<string, Map<string, number>>();
  const seen = new Map<string, Set<string>>();
  const k = (s: string, d: string) => `${s}:${d}`;
  return {
    async note(s, d, viewer, at) {
      const h = viewerHash(s, viewer);
      if (!live.has(k(s, d))) live.set(k(s, d), new Map());
      if (!seen.has(k(s, d))) seen.set(k(s, d), new Set());
      live.get(k(s, d))?.set(h, at);
      seen.get(k(s, d))?.add(h);
    },
    async count(s, d, now) {
      return [...(live.get(k(s, d))?.values() ?? [])].filter((at) => now - at < PRESENT_MS).length;
    },
    unique: async (s, d) => seen.get(k(s, d))?.size ?? 0,
    async clear(s, d) { live.delete(k(s, d)); seen.delete(k(s, d)); },
  };
}

let store: PresenceStore = redisPresence;
export const presence = (): PresenceStore => store;
/** Checks swap in the memory store. */
export const setPresenceStore = (s: PresenceStore): void => { store = s; };
