import { redisWindowHit } from '../middleware/rateLimitStore';
import { logger } from '../utils/logger';

/**
 * Per-person, per-session limits on what people send over the studio socket
 * (security review 2026-11-25: chat had no rate limit). Counted in Redis so
 * every tab and every server instance share one count; when Redis cannot be
 * reached the count lives in this process's memory instead, which still stops
 * one noisy socket. A fixed window per key: the first hit starts the clock.
 * The sender is told calmly to slow down (event 'slow-down'); nobody else
 * sees anything.
 */

export interface SocketLimit { max: number; windowMs: number; message: string }

export const SOCKET_LIMITS = {
  chat: { max: 8, windowMs: 10_000, message: 'Slow down a little. Wait a few seconds, then send again.' },
  reaction: { max: 15, windowMs: 10_000, message: 'Slow down a little with the reactions.' },
  question: { max: 3, windowMs: 60_000, message: 'You asked a lot just now. Wait a minute, then ask again.' },
  vote: { max: 20, windowMs: 10_000, message: 'Slow down a little and try again.' },
  hand: { max: 6, windowMs: 60_000, message: 'Wait a moment before raising your hand again.' },
  crew: { max: 40, windowMs: 10_000, message: 'Too many changes at once. Try again in a few seconds.' },
  // The Mixer's faders send a few changes a second while dragged.
  mix: { max: 80, windowMs: 10_000, message: 'The mixer is changing very fast. Let go of the fader for a moment.' },
  // Live mic processing reports (one per settings change) and the voice-effects switch.
  audio: { max: 20, windowMs: 10_000, message: 'Your sound settings are changing very fast. Wait a moment.' },
} satisfies Record<string, SocketLimit>;

export type SocketLimitKind = keyof typeof SOCKET_LIMITS;

export type HitResult = { count: number; ttlMs: number };
export type HitStore = (key: string, windowMs: number) => Promise<HitResult>;

/** In-process fixed windows: the Redis fallback, and the fake the checks use. */
export function memoryHits(now: () => number = Date.now): HitStore {
  const windows = new Map<string, { count: number; until: number }>();
  return async (key, windowMs) => {
    const t = now();
    let w = windows.get(key);
    if (!w || w.until <= t) {
      w = { count: 0, until: t + windowMs };
      windows.set(key, w);
    }
    w.count += 1;
    if (windows.size > 10_000) for (const [k, v] of windows) if (v.until <= t) windows.delete(k);
    return { count: w.count, ttlMs: w.until - t };
  };
}

const fallback = memoryHits();

const redisHits: HitStore = async (key, windowMs) => {
  try {
    return await redisWindowHit(key, windowMs);
  } catch (error) {
    logger.debug('Socket rate limit: Redis unavailable, counting in memory', { error: (error as Error).message });
    return fallback(key, windowMs);
  }
};

let store: HitStore = redisHits;

/** Checks swap in a memory store; never called by the app. */
export function setSocketHitStoreForChecks(next: HitStore | null): void {
  store = next ?? redisHits;
}

export type Allowance = { ok: true } | { ok: false; retryMs: number; message: string };

/** One more of `kind` from this person in this session: allowed, or how long to wait. */
export async function takeSocketToken(kind: SocketLimitKind, sessionId: string, userId: string): Promise<Allowance> {
  const limit = SOCKET_LIMITS[kind];
  const { count, ttlMs } = await store(`rl:socket:${kind}:${sessionId}:${userId}`, limit.windowMs);
  if (count <= limit.max) return { ok: true };
  return { ok: false, retryMs: Math.max(ttlMs, 0), message: limit.message };
}

interface Emitter { emit: (event: string, data: unknown) => unknown }

/**
 * For handlers: takes a token, and on refusal tells only the sender
 * ('slow-down' with the kind, a one-line message and when to try again).
 */
export async function allowOrSlowDown(socket: Emitter, kind: SocketLimitKind, sessionId: string, userId: string | undefined): Promise<boolean> {
  if (!userId) return false;
  const verdict = await takeSocketToken(kind, sessionId, userId);
  if (verdict.ok) return true;
  socket.emit('slow-down', { sessionId, kind, message: verdict.message, retryMs: verdict.retryMs });
  return false;
}
