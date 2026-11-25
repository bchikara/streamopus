import type { Server } from 'socket.io';
import type { TalkbackTarget } from '../utils/producerControl';
import { emitTalkbackTo } from './stageView';

/**
 * Producer push-to-talk (owner decision 2026-11-24, Descript's Control Room).
 * Each producer has a chosen target (host by default) and whether they are
 * holding the talk button right now. The producer's mic track is published
 * muted and unmuted only while held; every studio client subscribes to it
 * only when it is the target (frontend lib/studio/routing.ts), and the
 * stream renderer never subscribes to producers at all.
 *
 * Memory only, like private talks: a talkback is momentary and must not
 * outlive a restart.
 */

export interface Talkback { by: string; to: TalkbackTarget; on: boolean }

const bySession = new Map<string, Map<string, Talkback>>();

function table(sessionId: string): Map<string, Talkback> {
  let t = bySession.get(sessionId);
  if (!t) { t = new Map(); bySession.set(sessionId, t); }
  return t;
}

export function talkbacksOf(sessionId: string): Talkback[] {
  return Array.from(bySession.get(sessionId)?.values() ?? []);
}

export function setTalkbackTarget(sessionId: string, by: string, to: TalkbackTarget): void {
  const t = table(sessionId);
  t.set(by, { by, to, on: t.get(by)?.on ?? false });
}

/** Returns true when something changed. */
export function setTalking(sessionId: string, by: string, on: boolean): boolean {
  const t = table(sessionId);
  const cur = t.get(by) ?? { by, to: 'host', on: false };
  if (cur.on === on && t.has(by)) return false;
  t.set(by, { ...cur, on });
  return true;
}

/** A producer left: forget their talkback, and any talkback aimed at someone who left. */
export function clearTalkbacksOf(sessionId: string, userId: string): boolean {
  const t = bySession.get(sessionId);
  if (!t) return false;
  let changed = t.delete(userId);
  for (const [by, tb] of t) if (tb.to === userId) { t.set(by, { by, to: 'host', on: false }); changed = true; }
  if (t.size === 0) bySession.delete(sessionId);
  return changed;
}

/** The control room sees every producer's talkback; a guest only the ones that reach them (services/stageView.ts). */
export function emitTalkback(io: Server, sessionId: string): void {
  void emitTalkbackTo(io, sessionId, talkbacksOf(sessionId));
}
