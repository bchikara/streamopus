import type { Server, Socket } from 'socket.io';
import mongoose from 'mongoose';
import crypto from 'node:crypto';
import Session from '../models/Session';
import { readJson, updateJson } from './studioStore';
import { crewRoomOf, isCrewIn } from './crewRoom';
import { guestStageView } from './stageView';
import type { StageState } from './stageState';
import { diffStage, nextRev, type StageCopy, type StageLike, type StagePatchMessage } from '../utils/stagePatch';

/**
 * A meeting's stage state as numbered copies and small changes
 * (utils/stagePatch.ts; docs/LARGE_MEETINGS.md section 6). The last state
 * sent and its number live in the studio store (Redis, shared by every
 * server), so every server patches from the same copy. Each socket's first
 * copy is whole and numbered (`stage-state` with `rev` and `copy`); after
 * that it gets `stage-patch` with only what changed in its own copy. A guest
 * whose projection did not change still gets the new number (a few bytes),
 * so the next patch applies. A client whose number does not match asks for
 * the whole state again (`stage:get`).
 *
 * Shows keep the whole state on every change (other screens read it raw).
 */

const TTL_SECONDS = 12 * 60 * 60;
const PROCESS = crypto.randomBytes(3).toString('hex');
const keyOf = (sessionId: string) => `studio:stage-last:${sessionId}`;

interface Last { rev: string; state: StageState }

const kinds = new Map<string, boolean>();
const KINDS_KEEP = 5000;

/** Is this session a meeting? A session's kind never changes, so it is remembered. */
export async function isMeetingSession(sessionId: string): Promise<boolean> {
  const known = kinds.get(sessionId);
  if (known !== undefined) return known;
  if (!mongoose.Types.ObjectId.isValid(sessionId)) return false;
  const s = await Session.findById(sessionId).select('kind').lean<{ kind?: string }>();
  const meeting = s?.kind === 'meeting';
  if (kinds.size >= KINDS_KEEP) kinds.clear();
  kinds.set(sessionId, meeting);
  return meeting;
}

/** Stores the state as the next copy; null when nothing but the clock changed (no new copy, nothing to send). */
async function advance(state: StageState): Promise<{ prev: Last | null; rev: string } | null> {
  return updateJson<Last | null, { prev: Last | null; rev: string } | null>(keyOf(state.sessionId), TTL_SECONDS, null, (cur) => {
    if (cur && !diffStage(cur.state as unknown as StageLike, state as unknown as StageLike)) return { next: cur, result: null };
    const rev = nextRev(cur?.rev ?? null, PROCESS);
    return { next: { rev, state }, result: { prev: cur, rev } };
  });
}

/** As it is stored and as a socket receives it (no undefined fields), so copies compare like for like. */
const plain = (s: StageState): StageState => JSON.parse(JSON.stringify(s)) as StageState;

const userOf = (data: unknown): string => String((data as { userId?: string } | undefined)?.userId ?? '');
const asLike = (s: StageState): StageLike => s as unknown as StageLike;

function patchFor(prev: Last, rev: string, sessionId: string, copy: StageCopy, before: StageState, after: StageState): StagePatchMessage {
  const patch = diffStage(asLike(before), asLike(after)) ?? { set: { serverNow: after.serverNow }, gone: [] };
  return { sessionId, base: prev.rev, rev, copy, patch };
}

/** Everyone in the meeting: the crew one patch for all, each guest a patch of their own projection. */
export async function emitStagePatched(io: Server, live: StageState): Promise<void> {
  const state = plain(live);
  const step = await advance(state);
  if (!step) return;
  const { prev, rev } = step;
  const sid = state.sessionId;
  const control = crewRoomOf(sid);
  const sockets = await io.in([`studio:${sid}`, control]).fetchSockets();
  // Still in the control room after a demotion: the guest's whole copy, never a crew patch (services/stageView.ts emitStage).
  const stale = sockets.filter((s) => s.rooms.has(control) && !isCrewIn(state, userOf(s.data)));
  const crew = stale.length ? io.to(control).except(stale.map((s) => s.id)) : io.to(control);
  if (prev) crew.emit('stage-patch', patchFor(prev, rev, sid, 'crew', prev.state, state));
  else crew.emit('stage-state', { ...state, rev, copy: 'crew' });
  for (const s of sockets) {
    if (s.rooms.has(control) && !stale.includes(s)) continue;
    const me = userOf(s.data);
    const mine = guestStageView(state, me);
    if (prev && !stale.includes(s)) s.emit('stage-patch', patchFor(prev, rev, sid, 'guest', guestStageView(prev.state, me), mine));
    else s.emit('stage-state', { ...mine, rev, copy: 'guest' });
  }
}

/**
 * One socket's whole, numbered copy (a join, or `stage:get` after a number
 * did not match). It is the last copy sent, so the next patch applies to it;
 * when the room has moved on since (a change not sent yet), everyone is sent
 * that change right after, this socket included.
 */
export async function sendStageNumbered(io: Server, socket: Pick<Socket, 'emit' | 'data'>, live: StageState, role: 'host' | 'producer' | 'guest', broadcast: (io: Server, sessionId: string) => Promise<void>): Promise<void> {
  const fresh = plain(live);
  let last = await readJson<Last | null>(keyOf(fresh.sessionId), null);
  if (!last) {
    await advance(fresh);
    last = await readJson<Last | null>(keyOf(fresh.sessionId), null);
  }
  if (!last) return;
  const copy: StageCopy = role === 'guest' ? 'guest' : 'crew';
  const body = copy === 'crew' ? last.state : guestStageView(last.state, userOf(socket.data));
  socket.emit('stage-state', { ...body, rev: last.rev, copy });
  if (diffStage(asLike(last.state), asLike(fresh))) await broadcast(io, fresh.sessionId);
}
