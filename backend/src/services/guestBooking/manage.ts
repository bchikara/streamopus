import mongoose from 'mongoose';
import Session, { type ISession } from '../../models/Session';
import { Project } from '../../models/Project';
import User from '../../models/User';
import { BookingPage } from '../../models/BookingPage';
import { GuestBooking, type IGuestBooking } from '../../models/GuestBooking';
import { ReleaseSignature } from '../../models/ReleaseSignature';
import { changeable, isOpenSlot, openSlots, sessionTimes } from '../../utils/guestBookingRules';
import { emailedInvitees, sendSessionCancellations, sendSessionInvites } from '../sessionInvites';
import { hostBusy, sessionSlotOf } from './busy';
import { withHostLock } from './hostLock';
import { PHOTO_KEY_MS, photoTokenMatches, tokenId, tokenMatches } from './tokens';
import { joinLinkOf, sendBookingMails } from './emails';
import { releaseOf } from './pages';
import { signatureView } from './releases';
import { SLOT_TAKEN, slotSettingsOf } from './book';
import type { Done, Fail } from './pages';
import { logger } from '../../utils/logger';

/**
 * The guest's own booking link (/booking/<token>): see it, pick a new time,
 * cancel, sign the release. A token that does not match (constant-time) is
 * the same 404 as a booking that does not exist. Moves and cancels stop when
 * the session starts; the host can still change it from the studio.
 */

const DAY = 86_400_000;
const fail = (status: number, message: string, code?: string): Fail & { code?: string } => ({ ok: false, status, message, ...(code ? { code } : {}) });

/** The booking a manage token opens. Opening it changes nothing (no verification as a side effect). */
export async function bookingByToken(raw: unknown): Promise<IGuestBooking | null> {
  const id = tokenId(raw);
  if (!id) return null;
  const b = await GuestBooking.findById(id);
  return b && tokenMatches(String(raw), b) ? b : null;
}

/**
 * "Yes, this is my signature" on the emailed booking link (security review
 * 2026-12-11): the only way a release signed on the public booking form
 * becomes verified. Live bookings only: a cancelled booking's form signature
 * stays unverified.
 */
export async function confirmSignature(b: IGuestBooking, now = new Date()): Promise<Done<true>> {
  if (b.status !== 'booked') return fail(409, 'This booking is cancelled.');
  const sig = await ReleaseSignature.findOne({ bookingId: b._id }).select('via').lean<{ via: string }>();
  if (!sig) return fail(409, 'There is no signature to confirm. Sign the release below.');
  if (sig.via !== 'booking' || b.signatureConfirmedAt) return { ok: true, value: true };
  const r = await GuestBooking.updateOne({ _id: b._id, status: 'booked', signatureConfirmedAt: null }, { $set: { signatureConfirmedAt: now } });
  if (!r.modifiedCount) return fail(409, 'This booking is cancelled.');
  b.signatureConfirmedAt = now;
  return { ok: true, value: true };
}

/** A booking by its photo key (the booking browser's only key): headshot uploads in the first minutes only. */
export async function bookingByPhotoKey(raw: unknown, now = Date.now()): Promise<IGuestBooking | null> {
  const id = tokenId(raw);
  if (!id) return null;
  const b = await GuestBooking.findById(id);
  return b && b.status === 'booked' && now - b.createdAt.getTime() < PHOTO_KEY_MS && photoTokenMatches(String(raw), b) ? b : null;
}

type Shown = 'booked' | 'cancelled' | 'over';

async function stateOf(b: IGuestBooking, now: number): Promise<{ shown: Shown; slot: { start: number; end: number } | null }> {
  const slot = await sessionSlotOf(b.sessionId);
  if (b.status === 'cancelled' || !slot || slot.status === 'cancelled') return { shown: 'cancelled', slot };
  if (slot.status === 'ended' || slot.end < now) return { shown: 'over', slot };
  return { shown: 'booked', slot };
}

/** What the guest sees on their booking page; never the host's other sessions or guests. */
export async function guestView(b: IGuestBooking, now = Date.now()) {
  const [{ shown, slot }, host, show, page, session, sig] = await Promise.all([
    stateOf(b, now), User.findById(b.hostId).select('name').lean<{ name?: string }>(), Project.findById(b.projectId).select('name').lean<{ name?: string }>(),
    BookingPage.findById(b.pageId).select('slug durationMin timezone').lean<{ slug?: string; durationMin?: number; timezone?: string }>(),
    Session.findById(b.sessionId).select('shareToken timezone').lean<{ shareToken?: string; timezone?: string }>(), ReleaseSignature.findOne({ bookingId: b._id }),
  ]);
  const release = b.releaseFormId ? await releaseOf(b.releaseFormId) : null;
  return {
    status: shown, show: show?.name || 'the show', host: host?.name || 'The host', start: slot?.start ?? b.startAt.getTime(), end: slot?.end ?? b.startAt.getTime() + b.durationMin * 60_000,
    hostTimezone: session?.timezone || page?.timezone || 'UTC', canChange: shown === 'booked' && Boolean(slot && changeable(slot.start, now)) && Boolean(page),
    guest: { name: b.guest.name, email: b.guest.email, bio: b.guest.bio, topics: b.guest.topics, hasHeadshot: Boolean(b.guest.headshotKey) },
    answers: b.answers, sessionId: String(b.sessionId), joinLink: shown === 'booked' && session?.shareToken ? joinLinkOf({ shareToken: session.shareToken }, b) : null,
    release: b.releaseFormId ? { name: sig?.formName ?? release?.name ?? 'Guest release', version: sig?.version ?? release?.version ?? 0, text: sig?.text ?? release?.text ?? '', signed: signatureView(sig, b.signatureConfirmedAt) } : null,
  };
}

/** Open times for a move: the page's hours, with this booking's own session not counted as busy. */
export async function slotsForMove(b: IGuestBooking, now = Date.now()): Promise<number[] | null> {
  const page = await BookingPage.findById(b.pageId);
  if (!page) return null;
  const busy = await hostBusy(b.hostId, now - DAY, now + (page.horizonDays + 2) * DAY, b.sessionId);
  return openSlots(slotSettingsOf(page), now, busy);
}

async function moveSession(session: ISession, start: number, durationMin: number, tz: string): Promise<void> {
  const times = sessionTimes(start, durationMin, tz);
  await Session.updateOne({ _id: session._id }, { $set: { ...times, timezone: tz }, $unset: { remindersSent: 1 }, $inc: { inviteSequence: 1 } });
  Object.assign(session, times, { timezone: tz, inviteSequence: (session.inviteSequence ?? 0) + 1 });
}

/** Others on the session (a producer the host added) get the ordinary update or cancel. */
const othersOf = (session: ISession, guestEmail: string) => emailedInvitees(session.invitees).filter((p) => p.email.toLowerCase() !== guestEmail.toLowerCase());

export async function reschedule(b: IGuestBooking, raw: unknown, now = Date.now()): Promise<Done<{ start: number }>> {
  const start = typeof raw === 'number' ? raw : Number.NaN;
  if (!Number.isFinite(start)) return fail(400, 'Pick a time.');
  const { shown, slot } = await stateOf(b, now);
  if (shown !== 'booked' || !slot || !changeable(slot.start, now)) return fail(409, 'This booking can no longer be moved. Write to the host.');
  const page = await BookingPage.findById(b.pageId);
  if (!page) return fail(409, 'The host closed this booking page. Write to the host to change the time.');
  const moved = await withHostLock(b.hostId, async (): Promise<Done<ISession>> => {
    const busy = await hostBusy(b.hostId, start - DAY, start + DAY, b.sessionId);
    if (!isOpenSlot(slotSettingsOf(page), start, Date.now(), busy)) return fail(409, SLOT_TAKEN, 'slot-taken');
    const session = await Session.findById(b.sessionId);
    if (!session || session.status !== 'scheduled') return fail(409, 'This booking can no longer be moved. Write to the host.');
    const r = await GuestBooking.updateOne({ _id: b._id, status: 'booked' }, { $set: { startAt: new Date(start), durationMin: page.durationMin }, $inc: { rescheduledCount: 1 } }).catch((e: { code?: number }) => {
      if (e.code === 11000) return null;
      throw e;
    });
    if (!r?.modifiedCount) return fail(409, SLOT_TAKEN, 'slot-taken');
    await moveSession(session, start, page.durationMin, page.timezone);
    return { ok: true, value: session };
  });
  if (!moved.ok) return moved;
  const session = moved.value;
  const show = await Project.findById(b.projectId).select('name').lean<{ name?: string }>();
  await sendBookingMails('moved', { booking: b, session, show: show?.name || page.title, slot: { start, end: start + page.durationMin * 60_000 } }, { wasStart: slot.start })
    .catch((e: Error) => logger.warn('Booking move emails failed', { error: e.message }));
  const others = othersOf(session, b.guest.email);
  if (others.length) await sendSessionInvites(session, others, 'update').catch((e: Error) => logger.warn('Move: other invitees not told', { error: e.message }));
  return { ok: true, value: { start } };
}

/** Cancels the booking and its session; both sides (and anyone else invited) are told with a calendar cancel. */
export async function cancelBooking(b: IGuestBooking, by: 'guest' | 'host', now = Date.now()): Promise<Done<true>> {
  const { shown, slot } = await stateOf(b, now);
  if (shown !== 'booked' || !slot) return fail(409, 'This booking is already cancelled or over.');
  if (by === 'guest' && !changeable(slot.start, now)) return fail(409, 'The show has started. Write to the host.');
  const claimed = await GuestBooking.findOneAndUpdate({ _id: b._id, status: 'booked' }, { $set: { status: 'cancelled', cancelledAt: new Date(now), cancelledBy: by } }, { new: true });
  if (!claimed) return fail(409, 'This booking is already cancelled.');
  const session = await Session.findOneAndUpdate({ _id: b.sessionId, status: 'scheduled' }, { $set: { status: 'cancelled' }, $inc: { inviteSequence: 1 } }, { new: true });
  if (!session) return { ok: true, value: true };
  const show = await Project.findById(b.projectId).select('name').lean<{ name?: string }>();
  await sendBookingMails('cancelled', { booking: claimed, session, show: show?.name || session.name, slot }, { cancelledBy: by })
    .catch((e: Error) => logger.warn('Booking cancel emails failed', { error: e.message }));
  const others = othersOf(session, b.guest.email);
  if (others.length) await sendSessionCancellations(session, others, false).catch((e: Error) => logger.warn('Cancel: other invitees not told', { error: e.message }));
  return { ok: true, value: true };
}

/** The green room tells us which studio identity came in through this booking's link (for the take warning). */
export async function noteGuestIdentity(b: IGuestBooking, sessionId: unknown, userId: string): Promise<boolean> {
  if (String(b.sessionId) !== String(sessionId) || !mongoose.Types.ObjectId.isValid(userId)) return false;
  const uid = new mongoose.Types.ObjectId(userId);
  const onCrew = await Session.exists({ _id: b.sessionId, crew: { $elemMatch: { userId: uid, role: 'guest' } } });
  if (!onCrew) return false;
  await GuestBooking.updateOne({ _id: b._id }, { $addToSet: { guestUserIds: uid } });
  return true;
}
