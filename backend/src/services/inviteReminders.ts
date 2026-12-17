import Session, { ISession } from '../models/Session';
import { bookingSlot } from './inviteEmail';
import { sendSessionInvites } from './sessionInvites';
import { sendDueWebinarEmails } from './webinarReminders';
import { runTick } from './monitoring/jobs';
import { sendDueBookingReminders } from './guestBooking/reminders';

/**
 * Reminder emails to invited guests and producers: the day before and an
 * hour before (podcast hosts' own advice, and what Calendly and Riverside
 * send), each with the join link, which opens on the camera and mic check.
 * Each reminder is claimed with an atomic update first, so two servers never
 * send it twice. Runs every minute; the same tick sends webinar registrants'
 * reminders, "We're live" and "Replay is ready" (services/webinarReminders.ts),
 * claimed the same way, and guest booking reminders (services/guestBooking/reminders.ts).
 */

const HOUR = 3600000;
const EVERY = 60000;

async function claim(session: ISession, which: 'day' | 'hour'): Promise<boolean> {
  const r = await Session.updateOne({ _id: session._id, [`remindersSent.${which}`]: { $exists: false } }, { $set: { [`remindersSent.${which}`]: new Date() } });
  return r.modifiedCount === 1;
}

export async function sendDueReminders(now = Date.now()): Promise<number> {
  const from = new Date(now - 2 * 86400000); const to = new Date(now + 3 * 86400000);
  const sessions = await Session.find({ status: 'scheduled', date: { $gte: from, $lte: to }, 'invitees.invitedAt': { $exists: true } });
  let sent = 0;
  for (const s of sessions) {
    const slot = bookingSlot(s.date, s.startTime, s.endTime, s.timezone || 'UTC');
    if (!slot || slot.start <= now) continue;
    const left = slot.start - now;
    const which = left <= 65 * 60000 ? 'hour' : left <= 24 * HOUR && left > 2 * HOUR ? 'day' : null;
    if (!which || s.remindersSent?.[which] || !(await claim(s, which))) continue;
    const people = s.invitees.filter((i) => i.invitedAt && !i.remindersOffAt && (i.role === 'guest' || i.role === 'producer')).map((i) => ({ email: i.email, role: i.role as 'guest' | 'producer' }));
    const r = await sendSessionInvites(s, people, which === 'day' ? 'reminder-day' : 'reminder-hour');
    sent += r.sent.length;
  }
  return sent;
}

export function startInviteReminders(): void {
  // Heartbeat and error tags for /health/ready (services/monitoring): a failing pass is reported, the loop keeps going.
  const tick = () => void runTick('invite-reminders', async () => {
    const results = await Promise.allSettled([sendDueReminders(), sendDueWebinarEmails(), sendDueBookingReminders()]);
    const failed = results.find((r): r is PromiseRejectedResult => r.status === 'rejected');
    if (failed) throw failed.reason;
  });
  setInterval(tick, EVERY).unref();
  setTimeout(tick, 30000).unref();
}
