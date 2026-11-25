import { readJson, updateJson } from './studioStore';

/**
 * Private talks for one session, kept in the studio store (Redis, services/studioStore.ts)
 * so a backend restart or a second server still knows who is talking. A talk
 * is directional: `by` (host or producer) talks to `with`. The rules are pure
 * so checks can run them without a store.
 */

export interface Talk { by: string; with: string }

/** Talks end when either side leaves; this only removes one nobody ended (a crash mid-talk). */
export const TALK_TTL_SECONDS = 6 * 60 * 60;

const keyOf = (sessionId: string) => `studio:talks:${sessionId}`;

export function withoutTalksOf(talks: Talk[], userId: string): Talk[] {
  return talks.filter((t) => t.by !== userId && t.with !== userId);
}

/** The talks after `by` starts one with `withId` (replacing their own), or null when the target is busy. */
export function withTalk(talks: Talk[], by: string, withId: string): Talk[] | null {
  const others = talks.filter((t) => t.by !== by);
  if (others.some((t) => t.with === withId || t.by === withId)) return null;
  return [...others, { by, with: withId }];
}

export function readTalks(raw: unknown): Talk[] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((t: unknown) => {
    const x = t as { by?: unknown; with?: unknown } | null;
    return x && typeof x.by === 'string' && typeof x.with === 'string' ? [{ by: x.by, with: x.with }] : [];
  });
}

export async function talksOf(sessionId: string): Promise<Talk[]> {
  return readTalks(await readJson<unknown>(keyOf(sessionId), []));
}

/** Ends every talk the user is part of. Resolves true when something changed. */
export function endTalksOf(sessionId: string, userId: string): Promise<boolean> {
  return updateJson<unknown, boolean>(keyOf(sessionId), TALK_TTL_SECONDS, [], (raw) => {
    const before = readTalks(raw);
    const after = withoutTalksOf(before, userId);
    if (after.length === before.length) return { next: before.length ? before : null, result: false };
    return { next: after.length ? after : null, result: true };
  });
}

/** Starts a talk, replacing any the initiator already had. Resolves false if the target is already in one. */
export function startTalk(sessionId: string, by: string, withId: string): Promise<boolean> {
  return updateJson<unknown, boolean>(keyOf(sessionId), TALK_TTL_SECONDS, [], (raw) => {
    const before = readTalks(raw);
    const after = withTalk(before, by, withId);
    return after ? { next: after, result: true } : { next: before.length ? before : null, result: false };
  });
}
