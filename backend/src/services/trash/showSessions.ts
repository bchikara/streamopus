import mongoose from 'mongoose';
import Session, { type ISession } from '../../models/Session';
import { IN_TRASH, NOT_TRASHED } from '../../utils/trashRules';
import { afterBookingDeleted } from '../bookingChanges';
import { logger } from '../../utils/logger';

/**
 * The bookings of a show in the Trash (owner decision 2026-12-20): a booking
 * whose show is in the Trash must not run. Trashing the show pauses its
 * upcoming sessions (scheduled or waiting) by putting them in the Trash with
 * it (`trashedWith` = the show), so the soft-delete filter hides them from
 * Schedule and Today, the reminder and guest-email ticks skip them, the
 * studio cannot open them and the join link says the show was removed.
 * Restoring the show brings them back with their reminders; deleting the
 * show forever cancels them, with the calendar cancellation to their guests.
 * A session on air when the show goes keeps running until it ends.
 */

type Id = mongoose.Types.ObjectId;
const PAUSABLE: ISession['status'][] = ['scheduled', 'waiting'];

export async function pauseShowSessions(projectId: Id, actorId: string, now: Date): Promise<number> {
  const r = await Session.updateMany(
    { projectId, status: { $in: PAUSABLE }, ...NOT_TRASHED },
    { $set: { deletedAt: now, deletedBy: new mongoose.Types.ObjectId(actorId), trashedWith: projectId } },
  );
  return r.modifiedCount;
}

export async function resumeShowSessions(projectId: Id): Promise<number> {
  const r = await Session.updateMany({ trashedWith: projectId, ...IN_TRASH }, { $set: { deletedAt: null }, $unset: { deletedBy: '', trashedWith: '' } });
  return r.modifiedCount;
}

/** Delete forever of the show: its paused bookings are cancelled (kept as cancelled, like before) and their guests told. */
export async function cancelShowSessions(projectId: Id): Promise<number> {
  const paused = await Session.find({ trashedWith: projectId, ...IN_TRASH }) as ISession[];
  for (const s of paused) {
    // Sends METHOD:CANCEL to the guests (or the series date's cancel) while it still reads as scheduled.
    afterBookingDeleted(s);
    await Session.updateOne({ _id: s._id, ...IN_TRASH }, { $set: { status: 'cancelled', deletedAt: null }, $unset: { deletedBy: '', trashedWith: '', projectId: '' }, $inc: { inviteSequence: 1 } });
  }
  if (paused.length) logger.info('Bookings of a show deleted forever were cancelled', { projectId: String(projectId), cancelled: paused.length });
  return paused.length;
}

/** What a join link of a session in the Trash says: null when the token is not one. */
export async function trashedLinkMessage(token: string): Promise<string | null> {
  if (!token) return null;
  const row = await Session.findOne({ $or: [{ shareToken: token }, { producerToken: token }], ...IN_TRASH }).select('trashedWith').lean<{ trashedWith?: Id } | null>();
  if (!row) return null;
  return row.trashedWith ? 'The host removed this show, so this session will not take place.' : 'The host removed this session.';
}
