import { ISession } from '../models/Session';
import { logger } from '../utils/logger';
import { bumpInviteSequence, emailedInvitees, sendSessionCancellations, sendSessionInvites } from './sessionInvites';
import { afterOccurrenceChange, afterOccurrenceDeleted, splitBySeries } from './series/occurrenceChanges';
import { afterBookingForListings, cancelListingsOf } from './social/scheduledStreams';

/**
 * What invited people hear when the host changes a booking, the way Calendly
 * and Zoom scheduling keep calendars in step: a new time is a METHOD:REQUEST
 * for the same event (higher SEQUENCE), a cancelled booking or a person taken
 * off the list is a METHOD:CANCEL. Reminders stop by themselves: they only go
 * to scheduled sessions and to people still on the list.
 */

/** Day, times and zone of a booking, to tell when it moved. */
export const slotKey = (s: { date: Date; startTime: string; endTime: string; timezone: string }): string =>
  `${new Date(s.date).toISOString().slice(0, 10)}|${s.startTime}|${s.endTime}|${s.timezone}`;

export interface BookingBefore {
  slot: string;
  status: ISession['status'];
  emailed: Array<{ email: string; role: 'guest' | 'producer' }>;
}

export const bookingBefore = (session: ISession): BookingBefore => ({
  slot: slotKey(session), status: session.status, emailed: emailedInvitees(session.invitees),
});

const warn = (session: ISession, what: string) => (e: Error) => logger.warn(what, { sessionId: String(session._id), error: e.message });

type Person = BookingBefore['emailed'][number];

export interface BookingEmailPlan {
  /** Everyone invited gets a cancellation (the booking was cancelled). */
  cancelAll: Person[];
  /** Taken off the list: a cancellation for them only. */
  removed: Person[];
  /** Still invited and the time moved: the new time, same calendar event. */
  update: Person[];
}

/** Who hears what after a change; each non-empty group raises the SEQUENCE once before sending. Pure. */
export function planBookingEmails(before: BookingBefore, after: { slot: string; status: ISession['status']; invitees: ISession['invitees'] }): BookingEmailPlan {
  const plan: BookingEmailPlan = { cancelAll: [], removed: [], update: [] };
  if (after.status === 'cancelled') {
    if (before.status !== 'cancelled') plan.cancelAll = before.emailed;
    return plan;
  }
  const still = new Set(after.invitees.map((i) => i.email.toLowerCase()));
  plan.removed = before.emailed.filter((p) => !still.has(p.email.toLowerCase()));
  if (after.slot !== before.slot && after.status === 'scheduled') plan.update = emailedInvitees(after.invitees);
  return plan;
}

async function notify(session: ISession, before: BookingBefore): Promise<void> {
  const full = planBookingEmails(before, { slot: slotKey(session), status: session.status, invitees: session.invitees });
  // One date of a repeating booking: people who hold the series event hear about this date as a change to it.
  const { series, plan, seriesPlan } = await splitBySeries(session, full);
  if (series && seriesPlan) await afterOccurrenceChange(series, session, seriesPlan);
  if (plan.cancelAll.length) {
    await bumpInviteSequence(session);
    await sendSessionCancellations(session, plan.cancelAll, false);
  }
  if (plan.removed.length) {
    await bumpInviteSequence(session);
    await sendSessionCancellations(session, plan.removed, true);
  }
  if (plan.update.length) {
    await bumpInviteSequence(session);
    await sendSessionInvites(session, plan.update, 'update');
  }
}

/** After the booking is saved: emails cancellations and new times in the background. */
export function afterBookingSaved(session: ISession, before: BookingBefore): void {
  void notify(session, before).catch(warn(session, 'Booking change emails failed'));
  // Upcoming streams listed on YouTube/Twitch move with the booking, or go when it is cancelled (stream-titles-schedule).
  afterBookingForListings(session, slotKey(session) !== before.slot);
}

/** Once a booking is deleted: everyone invited gets the cancellation, built from the copy still in memory. */
export function afterBookingDeleted(session: ISession): void {
  void cancelListingsOf(session._id).catch(warn(session, 'Stream listings not removed'));
  if (session.status === 'cancelled') return;
  if (session.seriesId) { void afterOccurrenceDeleted(session).catch(warn(session, 'Series date cancellation emails failed')); return; }
  const people = emailedInvitees(session.invitees);
  if (!people.length) return;
  session.inviteSequence = (session.inviteSequence ?? 0) + 1;
  void sendSessionCancellations(session, people, false).catch(warn(session, 'Cancellation emails failed'));
}
