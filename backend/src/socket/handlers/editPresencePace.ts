import type { Server } from 'socket.io';
import { presenceGapMs, type Presence } from '../../utils/editPresence';
import { PRESENCE_GAP_MAX_MS, PRESENCE_ROOM_BUDGET } from '../editRoomLimits';

/**
 * Pace of presence in a big edit room (tracker collab-coedit-load-test,
 * docs/COEDIT_LOAD.md): every tab's message goes to every other tab, so the
 * work grows with the square of the room. Past PRESENCE_ROOM_BUDGET
 * deliveries a second, a tab's presence is sent at most every
 * `presenceGapMs`; what arrives in between only replaces the position kept,
 * and the latest one goes out when the wait is over (trailing send), so a
 * playhead that stops is always shown where it stopped. The access check runs
 * for every message that goes out, so a skipped one costs no database read.
 *
 * Kept outside socket.data: the adapter serialises that for fetchSockets,
 * and a timer cannot be.
 */

interface Pace { nextAt: number; timer: NodeJS.Timeout | null; latest: Presence }
const paces = new Map<string, Pace>();
const keyOf = (socketId: string, editId: string) => `${socketId}:${editId}`;

/** Tabs in the room on this instance (the adapter's local count). */
const roomSize = (io: Server, room: string): number => io.sockets.adapter.rooms.get(room)?.size ?? 0;

/**
 * Sends now (`send` is called) when this tab's wait is over, else once at the
 * end of it, whatever the latest position is then. Several messages inside
 * one wait lead to one send.
 */
export function pacePresence(io: Server, socketId: string, editId: string, room: string, p: Presence, send: (p: Presence) => Promise<void>): Promise<void> {
  const key = keyOf(socketId, editId);
  const pace = paces.get(key) ?? { nextAt: 0, timer: null, latest: p };
  pace.latest = p;
  paces.set(key, pace);
  const wait = pace.nextAt - Date.now();
  if (wait <= 0) {
    pace.nextAt = Date.now() + presenceGapMs(roomSize(io, room), PRESENCE_ROOM_BUDGET, PRESENCE_GAP_MAX_MS);
    return send(p);
  }
  pace.timer ??= setTimeout(() => {
    pace.timer = null;
    if (paces.get(key) !== pace) return;
    pace.nextAt = Date.now() + presenceGapMs(roomSize(io, room), PRESENCE_ROOM_BUDGET, PRESENCE_GAP_MAX_MS);
    void send(pace.latest);
  }, wait);
  return Promise.resolve();
}

/** The tab left the edit: nothing more goes out for it. */
export function forgetPace(socketId: string, editId: string): void {
  const key = keyOf(socketId, editId);
  const pace = paces.get(key);
  if (pace?.timer) clearTimeout(pace.timer);
  paces.delete(key);
}
