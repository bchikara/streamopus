import mongoose from 'mongoose';
import Session, { type ISession } from '../../models/Session';
import { Project } from '../../models/Project';
import { GuestBooking } from '../../models/GuestBooking';
import { bookingSlot } from '../inviteEmail';
import { reminderDue } from '../../utils/guestBookingRules';
import { sendBookingMails } from './emails';

/**
 * Booking reminders a day and an hour before, to the guest (with their
 * studio link and reschedule/cancel link) and to the host. Runs on the
 * invite reminder tick (services/inviteReminders.ts). The time comes from
 * the session, so a move made in the studio is followed; each reminder is
 * claimed atomically for the start it is about, so two servers never send it
 * twice and a moved booking is reminded again for its new time.
 */

const DAY = 86_400_000;

export async function sendDueBookingReminders(now = Date.now()): Promise<number> {
  // Sessions near now first (their time may have been moved in the studio), then the live bookings on them.
  const near = await Session.find({ status: 'scheduled', date: { $gte: new Date(now - 2 * DAY), $lte: new Date(now + 3 * DAY) } }).select('_id').limit(5000).lean<Array<{ _id: mongoose.Types.ObjectId }>>();
  if (!near.length) return 0;
  const rows = await GuestBooking.find({ status: 'booked', sessionId: { $in: near.map((s) => s._id) } }).limit(500);
  let sent = 0;
  for (const b of rows) {
    const session = await Session.findById(b.sessionId).select('name date startTime endTime timezone status shareToken slug inviteSequence userId') as ISession | null;
    if (!session || session.status !== 'scheduled') continue;
    const slot = bookingSlot(session.date, session.startTime, session.endTime, session.timezone || 'UTC');
    const which = slot ? reminderDue(slot.start, now) : null;
    if (!slot || !which) continue;
    const field = which === 'day' ? 'reminded.dayFor' : 'reminded.hourFor';
    const at = new Date(slot.start);
    const claim = await GuestBooking.updateOne({ _id: b._id, status: 'booked', [field]: { $ne: at } }, { $set: { [field]: at } });
    if (claim.modifiedCount !== 1) continue;
    // Within the hour the day reminder is pointless: mark it too, so a late booking does not get both.
    if (which === 'hour') await GuestBooking.updateOne({ _id: b._id }, { $set: { 'reminded.dayFor': at } });
    // Booked in the last hour for tomorrow: the confirmation just went out, so the day reminder is skipped.
    if (which === 'day' && now - b.createdAt.getTime() < 3600_000) continue;
    const show = await Project.findById(b.projectId).select('name').lean<{ name?: string; _id: mongoose.Types.ObjectId }>();
    await sendBookingMails(which === 'day' ? 'reminder-day' : 'reminder-hour', { booking: b, session, show: show?.name || session.name, slot });
    sent++;
  }
  return sent;
}
