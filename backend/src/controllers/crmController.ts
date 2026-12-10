import type { Request, Response } from 'express';
import mongoose from 'mongoose';
import { env } from '../config/env';
import { logger } from '../utils/logger';
import Session from '../models/Session';
import Webinar, { type IWebinar } from '../models/Webinar';
import { CRM_FIELDS, crmOf, isCrmVendor, sanitizeCrm, type CrmVendor } from '../utils/crmRules';
import { ADAPTERS, crmConfig } from '../services/crm/config';
import {
  connectWithKey, crmConnectionOf, crmHttp, disconnect, finishConnect, listVendors, startConnect, VendorUnavailableError, withCrm,
} from '../services/crm/connections';
import { contactsOf, queueAll, retryFailed } from '../services/crm/sync';
import { isConnectorError } from '../services/crm/types';

/**
 * Webinar CRM sync (services/crm/), the host's side.
 *
 * GET    /api/crm                              -> {vendors}
 * POST   /api/crm/:vendor/connect {back}       -> {url} (+ browser-binding cookie); OAuth vendors
 * POST   /api/crm/:vendor/key {apiKey}         API-key vendors (Mailchimp), checked with the vendor first
 * GET    /api/crm/oauth/:vendor/callback       the vendor sends the browser back (state + cookie, no sign-in)
 * GET    /api/crm/:vendor/lists                Mailchimp audiences
 * DELETE /api/crm/:vendor                      revoke at the vendor, then forget
 * GET    /api/crm/session/:sessionId           this webinar's CRM settings, the CRM's fields, vendors, contacts
 * PUT    /api/crm/session/:sessionId           {vendor?, mapping?, sync?, listId?, webhook?}
 * POST   /api/crm/session/:sessionId/retry     failed and reconnect contacts get a fresh turn
 * POST   /api/crm/session/:sessionId/resend    every registrant is sent again (after a mapping change)
 *
 * Owner of the session only (registrants are the host's, as in webinarHostController); anyone else 404.
 * A CRM without its app answers 503 code 'not-set-up' ("coming soon to Cue").
 */

const userIdOf = (req: Request): string => String(req.user?.userId);
const BIND_COOKIE = 'cue_crm_bind';
const BIND_PATH = '/api/crm/oauth';

function fail(res: Response, error: unknown, what: string): void {
  if (error instanceof VendorUnavailableError) { res.status(503).json({ success: false, code: 'not-set-up', message: error.message }); return; }
  if (isConnectorError(error)) {
    const status = error.status === 400 || error.status === 404 ? error.status : error.kind === 'reconnect' ? 409 : 502;
    res.status(status).json({ success: false, code: error.kind === 'reconnect' ? 'reconnect' : undefined, message: error.message });
    return;
  }
  logger.error(`${what} failed`, error as Error);
  res.status(500).json({ success: false, message: `Could not ${what}. Try again.` });
}

function vendorParam(req: Request, res: Response): CrmVendor | null {
  if (isCrmVendor(req.params.vendor)) return req.params.vendor;
  res.status(404).json({ success: false, message: 'Unknown CRM' });
  return null;
}

async function ownWebinar(req: Request): Promise<IWebinar | null> {
  const id = String(req.params.sessionId ?? '');
  if (!mongoose.Types.ObjectId.isValid(id) || !req.user?.userId) return null;
  const session = await Session.findOne({ _id: id, userId: req.user.userId }).select('_id');
  return session ? Webinar.findOne({ sessionId: session._id }) : null;
}

const notFound = (res: Response) => res.status(404).json({ success: false, message: 'Registration is not turned on for this booking.' });

export const getVendors = async (req: Request, res: Response): Promise<void> => {
  try { res.json({ success: true, vendors: await listVendors(userIdOf(req)) }); } catch (error) { fail(res, error, 'load CRMs'); }
};

export const postConnect = async (req: Request, res: Response): Promise<void> => {
  const vendor = vendorParam(req, res);
  if (!vendor) return;
  try {
    const { url, bind } = await startConnect(userIdOf(req), vendor, `${req.protocol}://${req.get('host') ?? ''}`, (req.body as { back?: unknown } | undefined)?.back);
    res.cookie(BIND_COOKIE, bind, { httpOnly: true, secure: true, sameSite: env.NODE_ENV === 'production' ? 'lax' : 'none', maxAge: 10 * 60_000, path: BIND_PATH });
    res.json({ success: true, url });
  } catch (error) { fail(res, error, 'start connecting'); }
};

export const postKey = async (req: Request, res: Response): Promise<void> => {
  const vendor = vendorParam(req, res);
  if (!vendor) return;
  try {
    const name = await connectWithKey(userIdOf(req), vendor, (req.body as { apiKey?: unknown } | undefined)?.apiKey);
    res.json({ success: true, name, vendors: await listVendors(userIdOf(req)) });
  } catch (error) { fail(res, error, 'connect'); }
};

export const getCallback = async (req: Request, res: Response): Promise<void> => {
  const vendor = vendorParam(req, res);
  if (!vendor) return;
  const front = crmConfig().frontendUrl;
  const str = (v: unknown) => (typeof v === 'string' ? v.slice(0, 2000) : undefined);
  const bind = (req.cookies as Record<string, string> | undefined)?.[BIND_COOKIE];
  res.clearCookie(BIND_COOKIE, { path: BIND_PATH });
  try {
    const r = await finishConnect(vendor, { code: str(req.query.code), state: str(req.query.state), error: str(req.query.error) }, bind);
    const where = `${front}${r.back}${r.back.includes('?') ? '&' : '?'}crm=${vendor}`;
    res.redirect(302, r.ok ? `${where}&connected=1#crm` : `${where}&error=${encodeURIComponent(r.message)}#crm`);
  } catch (error) {
    logger.error('CRM OAuth return failed', error as Error);
    res.redirect(302, `${front}/dashboard/settings?crm=${vendor}&error=${encodeURIComponent('The CRM was not connected. Try again.')}`);
  }
};

export const getLists = async (req: Request, res: Response): Promise<void> => {
  const vendor = vendorParam(req, res);
  if (!vendor) return;
  try {
    const lists = ADAPTERS[vendor].lists;
    const c = await crmConnectionOf(userIdOf(req), vendor);
    if (!lists || !c) { res.status(404).json({ success: false, message: 'Nothing to pick here.' }); return; }
    const http = crmHttp();
    res.json({ success: true, lists: await withCrm(c, (link) => lists(http, link)) });
  } catch (error) { fail(res, error, 'load the audiences'); }
};

export const deleteVendor = async (req: Request, res: Response): Promise<void> => {
  const vendor = vendorParam(req, res);
  if (!vendor) return;
  try {
    if (!(await disconnect(userIdOf(req), vendor))) { res.status(404).json({ success: false, message: 'That CRM is not connected.' }); return; }
    res.json({ success: true, vendors: await listVendors(userIdOf(req)) });
  } catch (error) { fail(res, error, 'disconnect'); }
};

async function viewOf(req: Request, w: IWebinar) {
  return { crm: crmOf(w.crm), fields: CRM_FIELDS, vendors: await listVendors(userIdOf(req)), contacts: await contactsOf(w) };
}

export const getWebinarCrm = async (req: Request, res: Response): Promise<void> => {
  try {
    const w = await ownWebinar(req);
    if (!w) { notFound(res); return; }
    res.setHeader('Cache-Control', 'no-store');
    res.json({ success: true, ...(await viewOf(req, w)) });
  } catch (error) { fail(res, error, 'load CRM sync'); }
};

export const putWebinarCrm = async (req: Request, res: Response): Promise<void> => {
  try {
    const w = await ownWebinar(req);
    if (!w) { notFound(res); return; }
    const next = sanitizeCrm(req.body, crmOf(w.crm), w.fields);
    if (typeof next === 'string') { res.status(400).json({ success: false, message: next }); return; }
    await Webinar.updateOne({ _id: w._id }, { $set: { crm: next } });
    w.crm = next;
    res.json({ success: true, ...(await viewOf(req, w)) });
  } catch (error) { fail(res, error, 'save CRM sync'); }
};

export const postRetry = async (req: Request, res: Response): Promise<void> => {
  try {
    const w = await ownWebinar(req);
    if (!w) { notFound(res); return; }
    res.json({ success: true, queued: await retryFailed(w) });
  } catch (error) { fail(res, error, 'retry'); }
};

export const postResend = async (req: Request, res: Response): Promise<void> => {
  try {
    const w = await ownWebinar(req);
    if (!w) { notFound(res); return; }
    if (!crmOf(w.crm).vendor && !crmOf(w.crm).webhook) { res.status(400).json({ success: false, message: 'Pick a CRM first.' }); return; }
    res.json({ success: true, queued: await queueAll(w, 'resend') });
  } catch (error) { fail(res, error, 'send again'); }
};
