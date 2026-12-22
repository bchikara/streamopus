import type { Server } from 'socket.io';
import { env } from '../config/env';
import { planOf } from '../config/plans';
import { logger } from '../utils/logger';
import { saveAllowed, seatHolders, SAVE_FULL_MESSAGE } from '../utils/editSeats';
import { accessFor } from './billing/entitlements';
import { editPayer } from './billing/payers';
import { editAccess } from './editRoom';
import { socketRef } from './socketRef';

/**
 * The plan side of editing together (rules in utils/editSeats.ts): how many
 * people may change one edit at once, from the edit's payer (its show's
 * workspace owner, else its maker; services/billing/payers.ts), never the
 * caller's own plan. Only with USAGE_ENFORCE, like every plan gate.
 */

/** The edit's cap, or null when not enforced. No payer (the edit is gone): nobody new. */
export async function editorCapOf(editId: string): Promise<number | null> {
  if (!env.USAGE_ENFORCE) return null;
  const payer = await editPayer(editId);
  if (!payer) return 0;
  return planOf((await accessFor(payer)).planId).editorsPerEdit;
}

type SeatData = { userId?: string; edits?: Record<string, { room?: string; seat?: boolean }> };

/** Who holds a seat in the room now (every instance, through the adapter). */
export async function holdersIn(io: Server, room: string): Promise<Set<string>> {
  const sockets = await io.in(room).fetchSockets();
  return seatHolders(sockets.map((s) => {
    const d = s.data as SeatData;
    const j = Object.values(d.edits ?? {}).find((x) => x.room === room);
    return { userId: d.userId, seat: j?.seat === true };
  }));
}

/**
 * Null when the save may go ahead, else the message for a 403: the edit is
 * at its cap and this person holds none of the seats. Fails open when the
 * room cannot be read (a save is never lost to a socket hiccup).
 */
export async function saveSeatRefusal(editId: string, userId: string): Promise<string | null> {
  if (!env.USAGE_ENFORCE) return null;
  const io = socketRef();
  if (!io) return null;
  try {
    const [access, cap] = await Promise.all([editAccess(editId, userId), editorCapOf(editId)]);
    if (!access || cap === null) return null;
    return saveAllowed(cap, await holdersIn(io, access.room), userId) ? null : SAVE_FULL_MESSAGE;
  } catch (error) {
    logger.warn('saveSeatRefusal could not read the room', { editId, error: (error as Error).message });
    return null;
  }
}
