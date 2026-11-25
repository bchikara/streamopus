import type { Server } from 'socket.io';
import type { TalkbackTarget } from '../utils/producerControl';
import { readJson, updateJson } from './studioStore';
import { emitTalkbackTo } from './stageView';

/**
 * Producer push-to-talk (owner decision 2026-11-24, Descript's Control Room).
 * Each producer has a chosen target (host by default) and whether they are
 * holding the talk button right now. The producer's mic track is published
 * muted and unmuted only while held; every studio client subscribes to it
 * only when it is the target (frontend lib/studio/routing.ts), and the
 * stream renderer never subscribes to producers at all.
 *
 * Kept in the studio store (Redis, services/studioStore.ts) like private
 * talks, so a backend restart or a second server keeps every producer's target.
 */

export interface Talkback { by: string; to: TalkbackTarget; on: boolean }

export const TALKBACK_TTL_SECONDS = 6 * 60 * 60;

const keyOf = (sessionId: string) => `studio:talkback:${sessionId}`;

export function readTalkbacks(raw: unknown): Talkback[] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((t: unknown) => {
    const x = t as { by?: unknown; to?: unknown; on?: unknown } | null;
    return x && typeof x.by === 'string' && typeof x.to === 'string' ? [{ by: x.by, to: x.to as TalkbackTarget, on: x.on === true }] : [];
  });
}

export function withTarget(list: Talkback[], by: string, to: TalkbackTarget): Talkback[] {
  const cur = list.find((t) => t.by === by);
  return [...list.filter((t) => t.by !== by), { by, to, on: cur?.on ?? false }];
}

/** The list after `by` presses or releases talk, or null when nothing changed. */
export function withTalking(list: Talkback[], by: string, on: boolean): Talkback[] | null {
  const cur = list.find((t) => t.by === by);
  if (cur && cur.on === on) return null;
  const base: Talkback = cur ?? { by, to: 'host', on: false };
  return [...list.filter((t) => t.by !== by), { ...base, on }];
}

/** A producer left: forget their talkback, and any talkback aimed at someone who left. Null when nothing changed. */
export function withoutTalkbacksOf(list: Talkback[], userId: string): Talkback[] | null {
  let changed = false;
  const next = list.flatMap((t): Talkback[] => {
    if (t.by === userId) { changed = true; return []; }
    if (t.to === userId) { changed = true; return [{ by: t.by, to: 'host', on: false }]; }
    return [t];
  });
  return changed ? next : null;
}

export async function talkbacksOf(sessionId: string): Promise<Talkback[]> {
  return readTalkbacks(await readJson<unknown>(keyOf(sessionId), []));
}

export function setTalkbackTarget(sessionId: string, by: string, to: TalkbackTarget): Promise<void> {
  return updateJson<unknown, void>(keyOf(sessionId), TALKBACK_TTL_SECONDS, [], (raw) => ({ next: withTarget(readTalkbacks(raw), by, to), result: undefined }));
}

/** Resolves true when something changed. */
export function setTalking(sessionId: string, by: string, on: boolean): Promise<boolean> {
  return updateJson<unknown, boolean>(keyOf(sessionId), TALKBACK_TTL_SECONDS, [], (raw) => {
    const list = readTalkbacks(raw);
    const next = withTalking(list, by, on);
    return next ? { next, result: true } : { next: list.length ? list : null, result: false };
  });
}

/** Resolves true when something changed. */
export function clearTalkbacksOf(sessionId: string, userId: string): Promise<boolean> {
  return updateJson<unknown, boolean>(keyOf(sessionId), TALKBACK_TTL_SECONDS, [], (raw) => {
    const list = readTalkbacks(raw);
    const next = withoutTalkbacksOf(list, userId);
    if (!next) return { next: list.length ? list : null, result: false };
    return { next: next.length ? next : null, result: true };
  });
}

/** The control room sees every producer's talkback; a guest only the ones that reach them (services/stageView.ts). */
export async function emitTalkback(io: Server, sessionId: string): Promise<void> {
  await emitTalkbackTo(io, sessionId, await talkbacksOf(sessionId));
}
