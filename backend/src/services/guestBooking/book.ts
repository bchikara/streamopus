import Session, { type ISession } from '../../models/Session';
import { Project } from '../../models/Project';
import { GuestBooking, type IGuestBooking } from '../../models/GuestBooking';
import type { IBookingPage } from '../../models/BookingPage';
import { ensureSlug } from '../sessionSlug';
import { canonicalTimeZone } from '../social/zonedTime';
import { isOpenSlot, readAnswers, readGuest, readSignature, sessionTimes, type GuestInput, type SlotSettings } from '../../utils/guestBookingRules';
import { hostBusy } from './busy';
import { withHostLock } from './hostLock';
import { newNonce, manageToken, photoToken } from './tokens';
import { sendBookingMails } from './emails';
import { signRelease } from './releases';
import { pageTakesBookings, type Done, type Fail } from './pages';
import { logger } from '../../utils/logger';
import { startingRoom } from '../../utils/meetingRoom';
import { env } from '../../config/env';

/**
 * A guest books a slot (Calendly's flow): the start must be one of the open
 * slots, checked again inside the host's lock (hostLock.ts) against every
 * session the host has, so two guests can never take one slot or overlapping
 * ones. The booking makes a scheduled Session in the show with the guest
 * invited (their reminders come from this module, so the ordinary invitee
 * reminders are off for them: `remindersOffAt`), then emails both sides with
 * the calendar invite. A release signed on the booking form is recorded too,
 * but counts for the host only once the guest confirms it on the emailed link. `token`
 * is for the server and checks only: the controller never answers it.
 */

const DAY = 86_400_000;
const fail = (status: number, message: string, code?: string): Fail & { code?: string } => ({ ok: false, status, message, ...(code ? { code } : {}) });

export const slotSettingsOf = (p: IBookingPage): SlotSettings => ({
  timezone: p.timezone, durationMin: p.durationMin, bufferMin: p.bufferMin, noticeHours: p.noticeHours, horizonDays: p.horizonDays, windows: p.windows,
});

export const SLOT_TAKEN = 'That time was just taken. Pick another one.';

interface BookInput { start: number; guest: GuestInput; answers: IGuestBooking['answers']; timezone?: string; signature?: Record<string, unknown> }

function readBookInput(page: IBookingPage, body: Record<string, unknown>): Done<BookInput> {
  const start = typeof body.start === 'number' ? body.start : Number.NaN;
  if (!Number.isFinite(start)) return fail(400, 'Pick a time.');
  const guest = readGuest((body.guest && typeof body.guest === 'object' ? body.guest : {}) as Record<string, unknown>);
  if (!guest.ok) return fail(400, guest.message);
  const answers = readAnswers(page.questions, body.answers);
  if (!answers.ok) return fail(400, answers.message);
  const sig = body.signature && typeof body.signature === 'object' ? (body.signature as Record<string, unknown>) : undefined;
  if (sig && page.releaseFormId) {
    const s = readSignature(sig);
    if (!s.ok) return fail(400, s.message);
  }
  return { ok: true, value: { start, guest: guest.value, answers: answers.value, timezone: canonicalTimeZone(body.timezone) ?? undefined, signature: page.releaseFormId ? sig : undefined } };
}

async function createSession(page: IBookingPage, input: BookInput, showName: string, now: Date): Promise<ISession> {
  const times = sessionTimes(input.start, page.durationMin, page.timezone);
  const session = await Session.create({
    userId: page.userId, projectId: page.projectId, name: `${input.guest.name} on ${showName}`.slice(0, 120), kind: 'show',
    meetingRoom: startingRoom('show', undefined, env.STUDIO_WAITING_ROOM_DEFAULT, env.ASK_TO_JOIN_DEFAULT),
    ...times, timezone: page.timezone, description: `Guest booking: ${input.guest.name}`,
    invitees: [{ email: input.guest.email, role: 'guest', invitedAt: now, remindersOffAt: now }], status: 'scheduled',
  });
  await ensureSlug(session);
  return session;
}

/** Inside the host's lock: the slot is still open, then the session and booking are written. */
async function claim(page: IBookingPage, input: BookInput, showName: string): Promise<Done<{ booking: IGuestBooking; session: ISession }>> {
  const now = Date.now();
  const busy = await hostBusy(page.userId, input.start - DAY, input.start + DAY);
  if (!isOpenSlot(slotSettingsOf(page), input.start, now, busy)) return fail(409, SLOT_TAKEN, 'slot-taken');
  const session = await createSession(page, input, showName, new Date(now));
  try {
    const booking = await GuestBooking.create({
      hostId: page.userId, pageId: page._id, projectId: page.projectId, sessionId: session._id, status: 'booked', startAt: new Date(input.start), durationMin: page.durationMin,
      guest: { ...input.guest, ...(input.timezone ? { timezone: input.timezone } : {}) }, answers: input.answers, nonce: newNonce(), releaseFormId: page.releaseFormId ?? null,
    });
    return { ok: true, value: { booking, session } };
  } catch (error) {
    await Session.deleteOne({ _id: session._id });
    if ((error as { code?: number }).code === 11000) return fail(409, SLOT_TAKEN, 'slot-taken');
    throw error;
  }
}

export async function bookSlot(page: IBookingPage, body: Record<string, unknown>, ctx: { country?: string } = {}): Promise<Done<{ token: string; photoKey: string; bookingId: string; signed: boolean }>> {
  if (!(await pageTakesBookings(page))) return fail(409, 'This page is not taking bookings right now.', 'closed');
  const read = readBookInput(page, body);
  if (!read.ok) return read;
  const input = read.value;
  const show = await Project.findById(page.projectId).select('name').lean<{ name?: string }>();
  const made = await withHostLock(page.userId, () => claim(page, input, show?.name || page.title));
  if (!made.ok) return made;
  const { booking, session } = made.value;
  let signed = false;
  if (input.signature) {
    const s = await signRelease(booking, input.signature, { via: 'booking', country: ctx.country });
    signed = s.ok;
  }
  const slot = { start: input.start, end: input.start + page.durationMin * 60_000 };
  await sendBookingMails('confirmed', { booking, session, show: show?.name || page.title, slot })
    .catch((e: Error) => logger.warn('Booking confirmation emails failed', { error: e.message }));
  return { ok: true, value: { token: manageToken(booking), photoKey: photoToken(booking), bookingId: String(booking._id), signed } };
}
