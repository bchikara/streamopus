import { Server } from 'socket.io';
import { logger } from '../utils/logger';
import Session from '../models/Session';
import { readJson, updateJson } from './studioStore';
import { findSessionRole, type SessionRole } from './sessionAccess';
import {
  breakoutRoomName, mayJoinRoom, nextDeadline, parseBreakoutRoomName, tick, viewFor,
  type BreakoutState, type Outcome, type PresentGuest,
} from '../utils/breakouts';

/**
 * Breakout rooms, server side (rules in utils/breakouts.ts). State lives in
 * the studio store (Redis, memory fallback) so late joiners, reconnects and a
 * second server see the same rooms. The timer runs here: one in-process
 * timeout per session for the next deadline, and every read applies the
 * state machine too, so a restart catches up on the next sync.
 */

const TTL_SECONDS = 12 * 60 * 60;
const keyOf = (sessionId: string) => `studio:breakouts:${sessionId}`;

type Change = (cur: BreakoutState | null, now: number) => Outcome | { ok: true; state: null };

/** The current state, with the timer applied (and saved when it moved on). */
export async function readBreakouts(sessionId: string, now = Date.now()): Promise<BreakoutState | null> {
  const cur = await readJson<BreakoutState | null>(keyOf(sessionId), null);
  const { next, changed } = tick(cur, now);
  if (!changed) return next;
  return updateJson<BreakoutState | null, BreakoutState | null>(keyOf(sessionId), TTL_SECONDS, null, (raw) => {
    const t = tick(raw, now);
    return { next: t.next, result: t.next };
  });
}

/** Apply one change atomically; answers the new state or the refusal. */
export async function changeBreakouts(sessionId: string, change: Change, now = Date.now()): Promise<{ ok: true; state: BreakoutState | null } | { ok: false; message: string }> {
  return updateJson<BreakoutState | null, { ok: true; state: BreakoutState | null } | { ok: false; message: string }>(keyOf(sessionId), TTL_SECONDS, null, (raw) => {
    const cur = tick(raw, now).next;
    const out = change(cur, now);
    if (!out.ok) return { next: cur, result: out };
    return { next: out.state, result: out };
  });
}

/** True while rooms are open or closing: recording is refused then. */
export async function breakoutsOpen(sessionId: string, now = Date.now()): Promise<boolean> {
  const s = await readBreakouts(sessionId, now).catch(() => null);
  return Boolean(s && s.phase !== 'draft');
}

/** A take runs, or a meeting's composite recording runs (services/meetingRecording.ts): rooms stay shut either way. */
export async function recordingBlocksRooms(sessionId: string): Promise<boolean> {
  const s = await Session.findById(sessionId).select('recordingActive kind programRecording').lean<{ recordingActive?: boolean; kind?: string; programRecording?: { egressId?: string } }>();
  return Boolean(s?.recordingActive || (s?.kind === 'meeting' && s.programRecording?.egressId));
}

export type RoleLookup = (sessionId: string, userId: string | undefined) => Promise<{ role: SessionRole } | null>;

/**
 * Token scoping for /api/livekit/token. A normal name is the session's main
 * room (anyone on the session). A breakout name gets a token only for the
 * guests assigned to that room and the crew, and only while rooms are open.
 */
export async function tokenRoom(roomName: string, userId: string | undefined, lookup: RoleLookup = findSessionRole, now = Date.now()): Promise<{ sessionId: string; room: string; role: SessionRole } | null> {
  const breakout = parseBreakoutRoomName(roomName);
  const sessionId = breakout ? breakout.sessionId : roomName;
  const access = await lookup(sessionId, userId);
  if (!access || !userId) return null;
  if (!breakout) return { sessionId, room: sessionId, role: access.role };
  const state = await readBreakouts(sessionId, now);
  if (!mayJoinRoom(state, userId, access.role, breakout.roomId)) return null;
  return { sessionId, room: breakoutRoomName(sessionId, breakout.roomId), role: access.role };
}

interface PresentPerson { userId: string; crew: boolean; emit: (event: string, data: unknown) => void }

async function presentPeople(io: Server, sessionId: string): Promise<PresentPerson[]> {
  const control = `studio:${sessionId}:control`;
  const sockets = await io.in(`studio:${sessionId}`).fetchSockets();
  return sockets
    .map((s) => ({ userId: String((s.data as { userId?: string }).userId ?? ''), crew: s.rooms.has(control), emit: (e: string, d: unknown) => { s.emit(e, d); } }))
    .filter((p) => p.userId);
}

/** Guests in the studio now, with the names they joined under, in join order. */
export async function presentGuests(io: Server, sessionId: string, names: (sessionId: string) => Promise<Map<string, string>>): Promise<PresentGuest[]> {
  const people = await presentPeople(io, sessionId);
  const known = await names(sessionId).catch(() => new Map<string, string>());
  const seen = new Set<string>();
  const out: PresentGuest[] = [];
  for (const p of people) {
    if (p.crew || seen.has(p.userId)) continue;
    seen.add(p.userId);
    out.push({ userId: p.userId, name: known.get(p.userId) ?? 'Guest' });
  }
  return out;
}

export interface EmitContext {
  guests: PresentGuest[];
  mainLive: boolean;
}

/** Send everyone in the studio their own view (or null when there are no rooms). */
export async function emitBreakouts(io: Server, sessionId: string, state: BreakoutState | null, ctx: EmitContext): Promise<void> {
  const people = await presentPeople(io, sessionId);
  for (const p of people) {
    const role: SessionRole = p.crew ? 'producer' : 'guest';
    const view = state ? viewFor(state, p.userId, role, ctx) : null;
    p.emit('breakout:state', { sessionId, view });
  }
  schedule(sessionId, state, () => { void onDeadline(io, sessionId, ctx); });
}

const timers = new Map<string, NodeJS.Timeout>();

function schedule(sessionId: string, state: BreakoutState | null, run: () => void): void {
  const old = timers.get(sessionId);
  if (old) clearTimeout(old);
  timers.delete(sessionId);
  const at = nextDeadline(state);
  if (at === null) return;
  const t = setTimeout(() => { timers.delete(sessionId); run(); }, Math.max(0, at - Date.now()) + 50);
  t.unref?.();
  timers.set(sessionId, t);
}

async function onDeadline(io: Server, sessionId: string, ctx: EmitContext): Promise<void> {
  try {
    const state = await readBreakouts(sessionId);
    await emitBreakouts(io, sessionId, state, ctx);
    if (!state) logger.info('Breakout rooms closed', { sessionId });
  } catch (error) {
    logger.error('Breakout timer failed', { sessionId, error: (error as Error).message });
  }
}
