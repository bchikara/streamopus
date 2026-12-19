import { Request, Response } from 'express';
import { pageBySlug, pageTakesBookings, publicView } from '../services/guestBooking/pages';
import { bookSlot, slotSettingsOf } from '../services/guestBooking/book';
import { hostBusy } from '../services/guestBooking/busy';
import { bookingByPhotoKey, bookingByToken, cancelBooking, confirmSignature, guestView, noteGuestIdentity, reschedule, slotsForMove } from '../services/guestBooking/manage';
import { signRelease } from '../services/guestBooking/releases';
import { readHeadshot, storeHeadshot } from '../services/guestBooking/headshot';
import { HostBusyError } from '../services/guestBooking/hostLock';
import { openSlots } from '../utils/guestBookingRules';
import { countryFrom } from '../utils/recordingConsent';
import { logger } from '../utils/logger';
import { holdOf } from '../services/trust/holds';

/**
 * Guest booking, the public side: the show's page /book/<slug> (its words,
 * open times, booking) and the guest's own link /booking/<token> (see, move,
 * cancel, sign the release, headshot). Open times are bare instants: nothing
 * about the host's other sessions or guests ever leaves the server. A token
 * that does not match is a 404, the same as no booking.
 */

const DAY = 86_400_000;
type Handler = (req: Request, res: Response) => Promise<void>;

function handle(what: string, fn: Handler) {
  return async (req: Request, res: Response): Promise<void> => {
    try {
      await fn(req, res);
    } catch (error) {
      if (error instanceof HostBusyError) { res.status(409).json({ success: false, code: 'busy', message: error.message }); return; }
      logger.error(`Guest booking (public): ${what} failed`, { error: (error as Error).message });
      if (!res.headersSent) res.status(500).json({ success: false, message: 'Something went wrong. Try again.' });
    }
  };
}

const body = (req: Request): Record<string, unknown> => (req.body && typeof req.body === 'object' && !Buffer.isBuffer(req.body) ? (req.body as Record<string, unknown>) : {});
const missing = (res: Response, message = 'This page does not exist.') => res.status(404).json({ success: false, message });
const fail = (res: Response, r: { status: number; message: string; code?: string }) => res.status(r.status).json({ success: false, message: r.message, ...(r.code ? { code: r.code } : {}) });

/**
 * The show's booking page, or null after answering: 404 when there is none, 410 with the REMOVED
 * words while its host is suspended (like every other public page), so a suspended account cannot
 * keep collecting guests' names, answers, photos and signatures under Cue's name.
 */
async function openPage(req: Request, res: Response): Promise<Awaited<ReturnType<typeof pageBySlug>>> {
  const page = await pageBySlug(req.params.slug);
  if (!page) { missing(res); return null; }
  const hold = await holdOf({ ownerId: page.userId });
  if (hold) { res.status(hold.status).json({ success: false, message: hold.message }); return null; }
  return page;
}

export const getBookingPage = handle('page', async (req, res) => {
  const page = await openPage(req, res);
  if (!page) return;
  res.setHeader('Cache-Control', 'no-store');
  res.json({ success: true, page: await publicView(page) });
});

export const getBookingSlots = handle('slots', async (req, res) => {
  const page = await openPage(req, res);
  if (!page) return;
  if (!(await pageTakesBookings(page))) return void res.json({ success: true, slots: [] });
  const now = Date.now();
  const busy = await hostBusy(page.userId, now - DAY, now + (page.horizonDays + 2) * DAY);
  res.setHeader('Cache-Control', 'no-store');
  res.json({ success: true, slots: openSlots(slotSettingsOf(page), now, busy), durationMin: page.durationMin });
});

export const postBooking = handle('book', async (req, res) => {
  const page = await openPage(req, res);
  if (!page) return;
  // Honeypot: the form's hidden `website` field is only ever filled by bots.
  const trap = body(req).website;
  if (typeof trap === 'string' && trap.trim()) return void res.status(400).json({ success: false, message: 'That did not go through.' });
  const r = await bookSlot(page, body(req), { country: countryFrom(req.headers) });
  if (!r.ok) return void fail(res, r);
  // The manage link goes only by email (security review 2026-12-11): answering it here would let anyone
  // book under someone else's address and sign as them. The browser gets a photo key for the headshot only.
  res.status(201).json({ success: true, signed: r.value.signed, photoKey: r.value.photoKey });
});

/**
 * Every /booking/<token> call starts here: the booking, or a 404. While the host is suspended only
 * cancelling stays open (a guest can always back out); seeing, moving, signing and photos answer 410.
 */
function withBooking(what: string, fn: (req: Request, res: Response, b: NonNullable<Awaited<ReturnType<typeof bookingByToken>>>) => Promise<void>, opts: { whileHeld?: boolean } = {}) {
  return handle(what, async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const b = await bookingByToken(req.params.token);
    if (!b) return void missing(res, 'This booking link does not work. Check the latest email about your booking.');
    const hold = opts.whileHeld ? null : await holdOf({ ownerId: b.hostId });
    if (hold) return void res.status(hold.status).json({ success: false, message: hold.message });
    await fn(req, res, b);
  });
}

export const getManaged = withBooking('manage view', async (_req, res, b) => { res.json({ success: true, booking: await guestView(b) }); });

export const getManagedSlots = withBooking('manage slots', async (_req, res, b) => {
  const slots = await slotsForMove(b);
  res.json({ success: true, slots: slots ?? [] });
});

export const postReschedule = withBooking('reschedule', async (req, res, b) => {
  const r = await reschedule(b, body(req).start);
  if (!r.ok) return void fail(res, r);
  res.json({ success: true, start: r.value.start });
});

export const postGuestCancel = withBooking('cancel', async (_req, res, b) => {
  const r = await cancelBooking(b, 'guest');
  if (!r.ok) return void fail(res, r);
  res.json({ success: true });
}, { whileHeld: true });

/** Signing on the booking link or in the green room (signed-in studio guests are noted on the record). */
export const postSign = withBooking('sign', async (req, res, b) => {
  if (b.status !== 'booked') return void res.status(409).json({ success: false, message: 'This booking is cancelled.' });
  const via = body(req).via === 'greenroom' ? 'greenroom' : 'link';
  const userId = req.user?.userId ? String(req.user.userId) : null;
  // The studio identity goes on the record only when it is a guest on this booking's session (security review 2026-12-11).
  const linked = via === 'greenroom' && userId ? await noteGuestIdentity(b, b.sessionId, userId) : false;
  const r = await signRelease(b, body(req), { via, country: countryFrom(req.headers), userId: linked ? userId : null });
  if (!r.ok) return void fail(res, r);
  res.json({ success: true, booking: await guestView(b) });
});

/** "Yes, this is my signature": the guest confirms the release signed on the booking form (manage.ts confirmSignature). */
export const postConfirmSignature = withBooking('confirm signature', async (_req, res, b) => {
  const r = await confirmSignature(b);
  if (!r.ok) return void fail(res, r);
  res.json({ success: true, booking: await guestView(b) });
});

export const putHeadshot = withBooking('headshot upload', async (req, res, b) => {
  const r = await storeHeadshot(b, req.body);
  if (!r.ok) return void fail(res, r);
  res.json({ success: true });
});

/** The booking page's headshot, right after booking, with the photo key (tokens.ts photoToken). */
export const putBookingPhoto = handle('booking photo', async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const b = await bookingByPhotoKey(req.params.photoKey);
  if (!b) return void missing(res, 'Add your photo from the link in your booking email.');
  const hold = await holdOf({ ownerId: b.hostId });
  if (hold) return void res.status(hold.status).json({ success: false, message: hold.message });
  const r = await storeHeadshot(b, req.body);
  if (!r.ok) return void fail(res, r);
  res.json({ success: true });
});

export const getOwnHeadshot = withBooking('headshot', async (_req, res, b) => {
  const shot = await readHeadshot(b);
  if (!shot) return void missing(res, 'No photo');
  res.setHeader('Content-Type', shot.type);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
  res.end(shot.bytes);
});

/** The green room: this signed-in studio guest came in through this booking's link. */
export const postSeen = withBooking('seen', async (req, res, b) => {
  const me = req.user?.userId ? String(req.user.userId) : '';
  const ok = me ? await noteGuestIdentity(b, body(req).sessionId, me) : false;
  res.json({ success: true, linked: ok });
});
