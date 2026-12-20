import type { Server, Socket } from 'socket.io';
import { logger } from '../../utils/logger';
import { teamStream } from '../../services/review/ownerStreams';
import { streamKeyOf, teamRoom } from '../../services/review/commentPush';
import { socketUserId } from './access';
import { editsOfUser } from '../../services/editRoom';

/**
 * Live comments in Cue (the editor's Comments panel, the Library's Review
 * tab): `comments:watch {take | edit}` joins the stream's team room after the
 * SAME access check as GET /api/comments: everyone who may open that take or
 * edit (services/review/ownerStreams.ts); anything else is refused. A
 * workspace change re-checks every watch (recheckCommentRooms, called with
 * the edit-room re-check) and leaves the rooms of a lost stream. The room only
 * carries nudges (services/review/commentPush.ts); the comments themselves
 * are read over REST. `comments:unwatch` leaves. A socket watches at most
 * MAX_WATCHED streams.
 */

const MAX_WATCHED = 8;
type Ack = (answer: unknown) => void;
const ackOf = (cb: unknown): Ack => (typeof cb === 'function' ? (cb as Ack) : () => undefined);
interface WatchData { commentRooms?: Record<string, string> }
const dataOf = (s: Socket): WatchData => s.data as WatchData;
const refOf = (p: unknown): Record<string, unknown> => (p && typeof p === 'object' ? (p as Record<string, unknown>) : {});
const nameOf = (r: Record<string, unknown>): string => (typeof r.edit === 'string' ? `edit:${r.edit}` : `take:${String(r.take)}`);

async function watch(socket: Socket, payload: unknown, ack: Ack): Promise<void> {
  const me = socketUserId(socket);
  const ref = refOf(payload);
  if (!me || (typeof ref.edit !== 'string' && typeof ref.take !== 'string')) { ack({ ok: false }); return; }
  const o = await teamStream(ref, me, 'view');
  if ('status' in o) { ack({ ok: false }); return; }
  const t = o.t;
  const d = dataOf(socket);
  d.commentRooms ??= {};
  const name = nameOf(ref);
  if (!d.commentRooms[name] && Object.keys(d.commentRooms).length >= MAX_WATCHED) { ack({ ok: false }); return; }
  const room = teamRoom(streamKeyOf(t));
  d.commentRooms[name] = room;
  // Also in the person's re-check room, so a workspace change re-checks this watch (services/editRoom.ts recheckEditRooms).
  await socket.join([room, editsOfUser(me)]);
  ack({ ok: true, stream: streamKeyOf(t) });
}

export function registerCommentWatchHandlers(_io: Server, socket: Socket): void {
  socket.on('comments:watch', async (payload: unknown, cb?: unknown) => {
    const ack = ackOf(cb);
    try { await watch(socket, payload, ack); } catch (error) {
      logger.error('comments:watch failed', { error: (error as Error).message });
      ack({ ok: false });
    }
  });
  socket.on('comments:unwatch', (payload: unknown) => {
    const d = dataOf(socket);
    const name = nameOf(refOf(payload));
    const room = d.commentRooms?.[name];
    if (!room || !d.commentRooms) return;
    delete d.commentRooms[name];
    void socket.leave(room);
  });
}

/** Re-checks one socket's comment watches (a workspace change): a stream it may no longer open is left. */
export async function recheckCommentRooms(s: { data: unknown; leave: (room: string) => void; emit: (ev: string, data: unknown) => void }, userId: string): Promise<void> {
  const rooms = (s.data as WatchData).commentRooms ?? {};
  for (const [name, room] of Object.entries(rooms)) {
    const [kind, id] = name.split(':');
    const o = await teamStream({ [kind]: id }, userId, 'view');
    if ('status' in o) { s.leave(room); delete rooms[name]; s.emit('comments:gone', { stream: name }); }
  }
}
