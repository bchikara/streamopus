import { Request, Response } from 'express';
import { createPage, deletePage, listPages, updatePage, type Done } from '../services/guestBooking/pages';
import { archiveForm, createForm, listForms, updateForm } from '../services/guestBooking/releases';
import { guestList, hostBooking } from '../services/guestBooking/guestList';
import { cancelBooking } from '../services/guestBooking/manage';
import { readHeadshot } from '../services/guestBooking/headshot';
import { releasePdf } from '../services/guestBooking/releasePdf';
import { ReleaseSignature } from '../models/ReleaseSignature';
import { Project } from '../models/Project';
import User from '../models/User';
import { signatureVerified } from '../utils/guestBookingRules';
import { logger } from '../utils/logger';

/**
 * Guest booking, the host's side (/api/guest-booking; owner only, anyone
 * else's page, release or booking is a 404): booking pages per show,
 * release forms, the guest list with release status, a guest's headshot,
 * the signed release as a PDF, and cancelling a booking.
 */

type Handler = (req: Request, res: Response, me: string) => Promise<void>;

function handle(what: string, fn: Handler) {
  return async (req: Request, res: Response): Promise<void> => {
    const me = req.user?.userId ? String(req.user.userId) : '';
    if (!me) { res.status(401).json({ success: false, message: 'Sign in first.' }); return; }
    try {
      await fn(req, res, me);
    } catch (error) {
      logger.error(`Guest booking: ${what} failed`, { error: (error as Error).message });
      if (!res.headersSent) res.status(500).json({ success: false, message: 'Something went wrong. Try again.' });
    }
  };
}

function answer<T>(res: Response, r: Done<T>, key: string, status = 200): void {
  if (!r.ok) { res.status(r.status).json({ success: false, message: r.message }); return; }
  res.status(status).json({ success: true, [key]: r.value });
}

const body = (req: Request): Record<string, unknown> => (req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {});
const notFound = (res: Response, what = 'Not found') => res.status(404).json({ success: false, message: what });

export const getPages = handle('list pages', async (_req, res, me) => {
  const [pages, forms] = await Promise.all([listPages(me), listForms(me)]);
  res.json({ success: true, ...pages, releases: forms });
});
export const postPage = handle('create page', async (req, res, me) => answer(res, await createPage(me, body(req)), 'page', 201));
export const putPage = handle('update page', async (req, res, me) => answer(res, await updatePage(me, req.params.id, body(req)), 'page'));
export const removePage = handle('delete page', async (req, res, me) => {
  if (!(await deletePage(me, req.params.id))) return void notFound(res, 'Booking page not found');
  res.json({ success: true });
});

export const getReleases = handle('list releases', async (_req, res, me) => { res.json({ success: true, releases: await listForms(me) }); });
export const postRelease = handle('create release', async (req, res, me) => answer(res, await createForm(me, body(req)), 'release', 201));
export const putRelease = handle('update release', async (req, res, me) => answer(res, await updateForm(me, req.params.id, body(req)), 'release'));
export const removeRelease = handle('archive release', async (req, res, me) => {
  if (!(await archiveForm(me, req.params.id))) return void notFound(res, 'Release not found');
  res.json({ success: true });
});

export const getGuests = handle('guest list', async (_req, res, me) => { res.json({ success: true, ...(await guestList(me)) }); });

export const postHostCancel = handle('host cancel', async (req, res, me) => {
  const b = await hostBooking(me, req.params.id);
  if (!b) return void notFound(res, 'Booking not found');
  answer(res, await cancelBooking(b, 'host'), 'cancelled');
});

export const getGuestHeadshot = handle('headshot', async (req, res, me) => {
  const b = await hostBooking(me, req.params.id);
  const shot = b ? await readHeadshot(b) : null;
  if (!shot) return void notFound(res);
  res.setHeader('Content-Type', shot.type);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
  res.setHeader('Cache-Control', 'private, max-age=300');
  res.end(shot.bytes);
});

export const getReleasePdf = handle('release pdf', async (req, res, me) => {
  const b = await hostBooking(me, req.params.id);
  const sig = b ? await ReleaseSignature.findOne({ bookingId: b._id }) : null;
  if (!b || !sig) return void notFound(res, 'No signed release for this booking');
  const [show, host] = await Promise.all([
    Project.findById(b.projectId).select('name').lean<{ name?: string }>(), User.findById(b.hostId).select('name').lean<{ name?: string }>(),
  ]);
  const pdf = releasePdf({ sig, show: show?.name || 'the show', host: host?.name || 'the host', verified: signatureVerified(sig.via, b.signatureConfirmedAt) });
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `inline; filename="release-${String(b._id)}.pdf"`);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', 'private, no-store');
  res.end(pdf);
});
