import mongoose from 'mongoose';
import Session from '../../models/Session';
import { bookingSlot } from '../inviteEmail';
import type { Interval } from '../../utils/guestBookingRules';

/**
 * The host's busy times: every session they own that is booked, waiting or
 * running, as instants. Only the times leave this module; the public slot
 * list never says what a time is busy with.
 */

const DAY = 86_400_000;
const LIVE = ['scheduled', 'waiting', 'active'];

type Row = { _id: mongoose.Types.ObjectId; date: Date; startTime: string; endTime: string; timezone?: string };

export async function hostBusy(hostId: mongoose.Types.ObjectId, from: number, to: number, skipSessionId?: mongoose.Types.ObjectId | string): Promise<Interval[]> {
  const rows = await Session.find({
    userId: hostId, status: { $in: LIVE }, date: { $gte: new Date(from - 2 * DAY), $lte: new Date(to + 2 * DAY) },
    ...(skipSessionId ? { _id: { $ne: skipSessionId } } : {}),
  }).select('date startTime endTime timezone').lean<Row[]>();
  const out: Interval[] = [];
  for (const r of rows) {
    const slot = bookingSlot(r.date, r.startTime, r.endTime, r.timezone || 'UTC');
    if (slot && slot.end > from - DAY && slot.start < to + DAY) out.push(slot);
  }
  return out;
}

/** The booked session's own slot (start and end instants) and status, or null. */
export async function sessionSlotOf(sessionId: mongoose.Types.ObjectId | string): Promise<{ start: number; end: number; status: string } | null> {
  const s = await Session.findById(sessionId).select('date startTime endTime timezone status').lean<Row & { status: string }>();
  if (!s) return null;
  const slot = bookingSlot(s.date, s.startTime, s.endTime, s.timezone || 'UTC');
  return slot ? { ...slot, status: s.status } : null;
}
