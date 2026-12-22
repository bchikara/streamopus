import { Server, Socket } from 'socket.io';
import { logger } from '../../utils/logger';
import { cleanPresence, takeToken, type Bucket, type Presence } from '../../utils/editPresence';
import { forgetPace, pacePresence } from './editPresencePace';
import { env } from '../../config/env';
import { displayName, editAccess, editsOfUser, savesSince } from '../../services/editRoom';
import { editorCapOf, holdersIn } from '../../services/editSeats';
import { fullLine, takesSeat } from '../../utils/editSeats';
import { reviewersOf } from '../../services/review/reviewPresence';
import { JOIN_BURST, JOIN_RATE, MAX_EDITS_PER_SOCKET, MAX_PEOPLE_LISTED, PRESENCE_BURST, PRESENCE_RATE } from '../editRoomLimits';
import { socketUserId } from './access';

/**
 * Presence in the video editor (tracker collab-coediting, phase 1): who has
 * an edit open, where their playhead and selection are and which part they
 * are working on. Access is checked against the database on EVERY join and
 * EVERY presence message (services/editRoom.ts editAccess), never cached; a
 * person who lost access is taken out of the room (`edit:gone`), a changed
 * right to edit is told (`edit:access`). The room is per edit and per
 * workspace. Edits themselves are saved over REST (PUT /api/edits/:id),
 * which checks access and the revision on its own; this file never changes
 * a document.
 *
 * Events in: `edit:join {editId, since?}` (ack {ok, canEdit, role, people,
 * me, rev, viewers, missed?}: `since` is the revision this editor last saw;
 * after a reconnect the saves made meanwhile come back in `missed`, from the
 * save log, so it can say who changed what; `viewers` are the people on a
 * review page of this edit (services/review/reviewPresence.ts)),
 * `edit:presence {editId, at?, from?, to?, doing?}`, `edit:leave {editId}`.
 * Seats (utils/editSeats.ts): past the plan's `editorsPerEdit` an editor
 * joins view-only (ack `canEdit: false, full: {cap, line}`); when a seat
 * holder leaves the room hears `edit:seat-free` and waiting tabs join again.
 * Events out (to the room): `edit:here`, `edit:presence` {editId, peer},
 * `edit:left` {editId, cid}; `edit:saved` comes from the save itself,
 * `edit:words` from a transcript correction (services/editRoomWords.ts),
 * `edit:viewer` from a review page's heartbeat.
 */

type Ack = (answer: unknown) => void;
const ackOf = (cb: unknown): Ack => (typeof cb === 'function' ? (cb as Ack) : () => undefined);

/** `canEdit`: the role's right to edit; `seat`: holds one of the edit's editing seats (both needed to change it). */
interface Joined { room: string; canEdit: boolean; seat: boolean; name: string; p: Presence }
interface EditSocketData { userId?: string; edits?: Record<string, Joined>; editJoinBucket?: Bucket; editPresenceBucket?: Bucket }
export interface Peer extends Presence { cid: string; userId: string; name: string; canEdit: boolean }

const dataOf = (s: { data: unknown }): EditSocketData => s.data as EditSocketData;
const peerOf = (cid: string, userId: string, j: Joined): Peer => ({ cid, userId, name: j.name, canEdit: j.canEdit && j.seat, ...j.p });
const idOf = (payload: unknown): unknown => (payload as { editId?: unknown } | null)?.editId;

function allowed(socket: Socket, kind: 'editJoinBucket' | 'editPresenceBucket'): boolean {
  const d = dataOf(socket);
  const [rate, burst] = kind === 'editJoinBucket' ? [JOIN_RATE, JOIN_BURST] : [PRESENCE_RATE, PRESENCE_BURST];
  const r = takeToken(d[kind], Date.now(), rate, burst);
  d[kind] = r.bucket;
  return r.ok;
}

/** Everyone else in the room, as their own sockets describe themselves (crosses instances through the adapter). */
async function peopleIn(io: Server, room: string, except: string): Promise<Peer[]> {
  const sockets = await io.in(room).fetchSockets();
  return sockets.filter((s) => s.id !== except).flatMap((s) => {
    const d = dataOf(s);
    const j = Object.values(d.edits ?? {}).find((x) => x.room === room);
    return j && d.userId ? [peerOf(s.id, d.userId, j)] : [];
  }).slice(0, MAX_PEOPLE_LISTED);
}

/** `quiet`: the same tab is joining again, so its seat is not offered to others. */
function leaveEdit(socket: Socket, editId: string, quiet = false): void {
  const d = dataOf(socket);
  const j = d.edits?.[editId];
  if (!j || !d.edits) return;
  delete d.edits[editId];
  forgetPace(socket.id, editId);
  void socket.leave(j.room);
  socket.to(j.room).emit('edit:left', { editId, cid: socket.id });
  if (j.seat && j.canEdit && !quiet && env.USAGE_ENFORCE) socket.to(j.room).emit('edit:seat-free', { editId });
}

/** Whether this person gets an editing seat (always, when the cap is off or they may only view). */
async function seatFor(io: Server, room: string, editId: string, me: string, canEdit: boolean): Promise<{ seat: boolean; cap: number | null }> {
  const cap = canEdit ? await editorCapOf(editId) : null;
  if (cap === null) return { seat: canEdit, cap };
  return { seat: takesSeat(cap, await holdersIn(io, room), me), cap };
}

async function join(io: Server, socket: Socket, payload: unknown, ack: Ack): Promise<void> {
  const me = socketUserId(socket);
  const editId = idOf(payload);
  if (!me || typeof editId !== 'string' || !allowed(socket, 'editJoinBucket')) { ack({ ok: false }); return; }
  const access = await editAccess(editId, me);
  if (!access) { ack({ ok: false }); return; }
  const d = dataOf(socket);
  d.edits ??= {};
  if (d.edits[editId]) leaveEdit(socket, editId, true);
  if (Object.keys(d.edits).length >= MAX_EDITS_PER_SOCKET) { ack({ ok: false, message: 'Too many edits open in this tab.' }); return; }
  const { seat, cap } = await seatFor(io, access.room, editId, me, access.canEdit);
  const joined: Joined = { room: access.room, canEdit: access.canEdit, seat, name: await displayName(me), p: {} };
  d.edits[editId] = joined;
  await socket.join([access.room, editsOfUser(me)]);
  const since = (payload as { since?: unknown }).since;
  const [people, viewers, missed] = await Promise.all([
    peopleIn(io, access.room, socket.id), reviewersOf(editId),
    typeof since === 'number' ? savesSince(editId, Math.floor(since), access.rev) : Promise.resolve(null),
  ]);
  socket.to(access.room).emit('edit:here', { editId, peer: peerOf(socket.id, me, joined) });
  const full = access.canEdit && !seat && cap !== null ? { full: { cap, line: fullLine(cap) } } : {};
  ack({ ok: true, me: socket.id, user: me, canEdit: access.canEdit && seat, role: access.role, people, rev: access.rev, viewers, ...full, ...(missed ? { missed: missed.saves, complete: missed.complete } : {}) });
}

/** One presence message in: paced by the room's size (editPresencePace.ts), checked and sent by sendPresence. */
async function presence(io: Server, socket: Socket, payload: unknown): Promise<void> {
  const me = socketUserId(socket);
  const editId = idOf(payload);
  const j = typeof editId === 'string' ? dataOf(socket).edits?.[editId] : undefined;
  if (!me || typeof editId !== 'string' || !j || !allowed(socket, 'editPresenceBucket')) return;
  await pacePresence(io, socket.id, editId, j.room, cleanPresence(payload), (p) => sendPresence(io, socket, editId, me, p));
}

/** Access is checked for every presence that goes out; a person who lost it leaves the room instead. */
async function sendPresence(io: Server, socket: Socket, editId: string, me: string, p: Presence): Promise<void> {
  try {
    const j = dataOf(socket).edits?.[editId];
    if (!j || !socket.connected) return;
    await checkedSend(io, socket, editId, me, j, p);
  } catch (error) {
    logger.error('edit:presence failed', { error: (error as Error).message });
  }
}

async function checkedSend(io: Server, socket: Socket, editId: string, me: string, j: Joined, p: Presence): Promise<void> {
  const access = await editAccess(editId, me);
  if (!access || access.room !== j.room) {
    leaveEdit(socket, editId);
    socket.emit('edit:gone', { editId });
    return;
  }
  if (access.canEdit !== j.canEdit) {
    j.canEdit = access.canEdit;
    // Losing the right gives the seat up; gaining it takes one if the edit has room.
    j.seat = access.canEdit && (await seatFor(io, j.room, editId, me, true)).seat;
    socket.emit('edit:access', { editId, canEdit: access.canEdit && j.seat });
  }
  j.p = p;
  socket.to(j.room).emit('edit:presence', { editId, peer: peerOf(socket.id, me, j) });
}

export function registerEditRoomHandlers(io: Server, socket: Socket): void {
  socket.on('edit:join', async (payload: unknown, cb?: unknown) => {
    const ack = ackOf(cb);
    try { await join(io, socket, payload, ack); } catch (error) {
      logger.error('edit:join failed', { error: (error as Error).message });
      ack({ ok: false });
    }
  });
  socket.on('edit:presence', async (payload: unknown) => {
    try { await presence(io, socket, payload); } catch (error) { logger.error('edit:presence failed', { error: (error as Error).message }); }
  });
  socket.on('edit:leave', (payload: unknown) => {
    const editId = idOf(payload);
    if (typeof editId === 'string') leaveEdit(socket, editId);
  });
  socket.on('disconnecting', () => {
    for (const editId of Object.keys(dataOf(socket).edits ?? {})) leaveEdit(socket, editId);
  });
}
