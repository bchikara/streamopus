import { Request, Response } from 'express';
import Registrant from '../models/Registrant';
import Session from '../models/Session';
import { findWebinarByPublicId, publicPage, register, registerLinkOf, slotOf, watchLinkOf, webinarHome } from '../services/webinarService';
import { customHostMatch } from '../middleware/customHost';
import { hostServes } from '../services/customDomains/resolve';
import { openByToken, replayCaptions, replayLink, watchView, type Opened } from '../services/webinarWatch';
import { googleCalendarLink, webinarIcs, type WebinarEvent } from '../services/webinarIcs';
import { logger } from '../utils/logger';
import { SoundFile } from '../models/SoundFile';
import type { SoundFormat } from '../services/soundFiles';
import { sendSound } from '../services/soundStream';
import { waitingRoomOf } from '../utils/waitingRoomRules';
import { holdOf, type Hold } from '../services/trust/holds';

/**
 * The audience's side, no sign-in: the registration page, registering, the
 * personal watch page, the replay (a redirect to a short signed R2 link, the
 * same way exports are downloaded), add-to-calendar, and unsubscribe.
 * Rate limits and the honeypot are in routes/webinarRoutes.ts and below.
 */

const fail = (res: Response, what: string) => (error: unknown) => {
  logger.error(what, error as Error);
  res.status(500).json({ success: false, message: 'Something went wrong. Try again in a minute.' });
};

function calendar(e: WebinarEvent, icsPath: string) {
  return { google: googleCalendarLink(e), ics: icsPath };
}

/** Taken down by staff or the host suspended (services/trust/holds.ts): 410 with a calm line. By id or custom address, like the page itself. */
async function heldPage(idOrSlug: string): Promise<Hold> {
  const w = await findWebinarByPublicId(idOrSlug);
  return w ? holdOf({ ownerId: w.userId, takedown: w.takedown }) : null;
}

/** On a workspace's custom domain, only its own pages take registrations (Cue's own hosts: every page). */
async function registersHere(res: Response, idOrSlug: string): Promise<boolean> {
  const match = customHostMatch(res);
  if (!match) return true;
  const w = await findWebinarByPublicId(idOrSlug);
  const session = w ? await Session.findById(w.sessionId).select('userId projectId') : null;
  return Boolean(session && (await hostServes(match, await webinarHome(session))));
}

const sendHold =(res: Response, hold: NonNullable<Hold>) => { res.setHeader('Cache-Control', 'no-store'); res.status(hold.status).json({ success: false, code: 'removed', message: hold.message }); };

/** GET /api/webinars/public/:publicId */
export const getPublicPage = async (req: Request, res: Response): Promise<void> => {
  try {
    const hold = await heldPage(String(req.params.publicId).slice(0, 64));
    if (hold) { sendHold(res, hold); return; }
    const page = await publicPage(String(req.params.publicId).slice(0, 64), customHostMatch(res));
    if (!page) { res.status(404).json({ success: false, message: 'This registration page does not exist.' }); return; }
    const url = registerLinkOf({ publicId: String(req.params.publicId) });
    const event = { uid: `register-${String(req.params.publicId)}`, title: page.title, start: page.start, end: page.end, url, description: page.description };
    res.json({ success: true, page: { ...page, calendar: calendar(event, `/api/webinars/public/${encodeURIComponent(String(req.params.publicId))}/event.ics`) } });
  } catch (e) { fail(res, 'Webinar page failed')(e); }
};

/**
 * POST /api/webinars/public/:publicId/register { name, email, answers, consent, timezone, website }
 * `website` is a field people never see: a bot that fills it gets the same
 * answer as a person and nothing is stored or sent.
 */
export const postRegister = async (req: Request, res: Response): Promise<void> => {
  try {
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    if (typeof body.website === 'string' && body.website.trim()) {
      logger.info('Webinar honeypot caught a sign-up', { publicId: String(req.params.publicId).slice(0, 64) });
      res.status(200).json({ success: true, kind: 'again' });
      return;
    }
    const hold = await heldPage(String(req.params.publicId).slice(0, 64));
    if (hold) { sendHold(res, hold); return; }
    if (!(await registersHere(res, String(req.params.publicId).slice(0, 64)))) { res.status(404).json({ success: false, message: 'This registration page does not exist.' }); return; }
    const r = await register(String(req.params.publicId).slice(0, 64), body);
    if (r.kind === 'refused') { res.status(r.status).json({ success: false, message: r.message, ...(r.fieldId ? { field: r.fieldId } : {}) }); return; }
    if (r.kind === 'checkout') { res.status(201).json({ success: true, kind: 'checkout', checkoutUrl: r.url, checkoutKey: r.key }); return; }
    res.status(r.kind === 'new' ? 201 : 200).json({ success: true, kind: r.kind, ...(r.kind === 'new' ? { watchUrl: r.watchLink } : {}) });
  } catch (e) { fail(res, 'Webinar registration failed')(e); }
};

/** GET /api/webinars/public/:publicId/event.ics — the event with the registration page as its link (before registering). */
export const getPublicIcs = async (req: Request, res: Response): Promise<void> => {
  try {
    const w = await findWebinarByPublicId(String(req.params.publicId).slice(0, 64));
    const session = w ? await Session.findById(w.sessionId) : null;
    if (!w || !session || !(await hostServes(customHostMatch(res), await webinarHome(session)))) { res.status(404).end(); return; }
    // Taken down or the host suspended: nothing from the event, the calendar file included (security review 2026-12-10).
    const hold = await holdOf({ ownerId: w.userId, takedown: w.takedown });
    if (hold) { sendHold(res, hold); return; }
    const slot = slotOf(session);
    sendIcs(res, webinarIcs({ uid: `register-${w.publicId}`, title: session.name, start: slot.start, end: slot.end, url: registerLinkOf(w), description: session.description }));
  } catch (e) { fail(res, 'Webinar calendar failed')(e); }
};

function sendIcs(res: Response, ics: string): void {
  res.setHeader('Content-Type', 'text/calendar; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="event.ics"');
  res.setHeader('Cache-Control', 'no-store');
  res.send(ics);
}

const gone = (res: Response) => res.status(404).json({ success: false, message: 'This watch link does not work. Use the latest email about this event.' });

/** The watch link's webinar, or the hold on it (410) when staff took it down or the host is suspended. */
async function openOrHold(token: unknown, res: Response): Promise<Opened | null> {
  const o = await openByToken(token, { held: true });
  // On a workspace's custom domain, only that workspace's events open (middleware/customHost.ts).
  if (!o || !(await hostServes(customHostMatch(res), await webinarHome(o.session)))) { gone(res); return null; }
  const hold = await holdOf({ ownerId: o.w.userId, takedown: o.w.takedown });
  if (hold) { sendHold(res, hold); return null; }
  return o;
}

/** GET /api/webinars/watch/:token */
export const getWatch = async (req: Request, res: Response): Promise<void> => {
  try {
    const o = await openOrHold(req.params.token, res);
    if (!o) return;
    const view = await watchView(o);
    const event = { uid: `webinar-${String(o.r._id)}`, title: view.title, start: view.start, end: view.end, url: watchLinkOf(o.r), description: view.description };
    res.setHeader('Cache-Control', 'no-store');
    res.json({ success: true, watch: { ...view, calendar: calendar(event, `/api/webinars/watch/${String(req.params.token)}/event.ics`) } });
  } catch (e) { fail(res, 'Watch page failed')(e); }
};

/** GET /api/webinars/watch/:token/event.ics — with the personal watch link. */
export const getWatchIcs = async (req: Request, res: Response): Promise<void> => {
  try {
    const o = await openOrHold(req.params.token, res);
    if (!o) return;
    const slot = slotOf(o.session);
    sendIcs(res, webinarIcs({ uid: `webinar-${String(o.r._id)}`, title: o.session.name, start: slot.start, end: slot.end, url: watchLinkOf(o.r), description: o.session.description }));
  } catch (e) { fail(res, 'Watch calendar failed')(e); }
};

/**
 * GET /api/webinars/watch/:token/music — the host's own waiting-room music
 * (one of their uploaded sounds), for their registrants only, until the show
 * is over. Built-in music is made in the browser and never asks here.
 */
export const getWaitingMusic = async (req: Request, res: Response): Promise<void> => {
  try {
    const o = await openOrHold(req.params.token, res);
    if (!o) return;
    const music = waitingRoomOf(o.w.waitingRoom).music;
    const over = o.session.status === 'ended' || o.session.status === 'cancelled' || Date.now() >= slotOf(o.session).end;
    const s = music.kind === 'upload' && music.soundId && !over
      ? await SoundFile.findOne({ _id: music.soundId, userId: o.w.userId }).select('file format').lean<{ file: string; format: SoundFormat }>()
      : null;
    if (!s || !(await sendSound(req, res, s))) res.status(404).json({ success: false, message: 'No music for this event.' });
  } catch (e) { fail(res, 'Waiting music failed')(e); }
};

/** GET /api/webinars/watch/:token/replay — 302 to a signed link; ?json=1 answers with it instead. */
export const getReplay = async (req: Request, res: Response): Promise<void> => {
  try {
    const o = await openOrHold(req.params.token, res);
    if (!o) return;
    const link = await replayLink(o);
    if ('refused' in link) { res.status(410).json({ success: false, message: link.refused }); return; }
    res.setHeader('Cache-Control', 'no-store');
    if (req.query.json === '1') { res.json({ success: true, url: link.url }); return; }
    res.redirect(302, link.url);
  } catch (e) { fail(res, 'Replay link failed')(e); }
};

/** GET /api/webinars/watch/:token/captions.vtt — the replay's captions (WebVTT), 404 when it has none. */
export const getReplayCaptions = async (req: Request, res: Response): Promise<void> => {
  try {
    const o = await openOrHold(req.params.token, res);
    if (!o) return;
    const vtt = await replayCaptions(o);
    if (!vtt) { res.status(404).json({ success: false, message: 'This replay has no captions.' }); return; }
    res.setHeader('Cache-Control', 'no-store');
    res.type('text/vtt').send(vtt);
  } catch (e) { fail(res, 'Captions failed')(e); }
};

/** POST /api/webinars/watch/:token/subscription { subscribed: boolean } — the unsubscribe link (and undo). */
export const postSubscription = async (req: Request, res: Response): Promise<void> => {
  try {
    // Stopping emails still works for a taken-down event: it shows nothing of it and only lets the person opt out.
    const o = await openByToken(req.params.token, { held: true });
    if (!o) { gone(res); return; }
    const on = (req.body as { subscribed?: unknown })?.subscribed === true;
    await Registrant.updateOne({ _id: o.r._id }, on ? { $unset: { unsubscribedAt: 1 } } : { $set: { unsubscribedAt: new Date() } });
    res.json({ success: true, subscribed: on });
  } catch (e) { fail(res, 'Unsubscribe failed')(e); }
};
