import type { Request, Response } from 'express';
import { SELLING_NOT_SET_UP } from '../config/payments';
import { StripeError } from '../services/billing/stripeApi';
import { NotSetUpError } from '../services/payments/payoutAccounts';
import { creatorPage, settingsView, updateSettings } from '../services/money/creatorMoney';
import { refundTipOf, startTip, tipsOf } from '../services/money/tips';
import { createTier, membersOf, startJoin, tiersOf, updateTier } from '../services/money/memberships';
import { emailMemberLink, memberView, memberWatch, portalLink, setCancel } from '../services/money/memberPortal';
import { logger } from '../utils/logger';
import { customHostMatch } from '../middleware/customHost';
import { creatorPageLook } from '../services/customDomains/creatorHost';
import { hostServes } from '../services/customDomains/resolve';
import { findWebinarByPublicId, webinarHome } from '../services/webinarService';
import Session, { type ISession } from '../models/Session';

/**
 * Tips and memberships over REST (/api/money). The creator's side needs a
 * signed-in full account and acts on their own rows only; the public side
 * (creator page, tip and join checkouts, member page by key) never takes an
 * amount from the request without checking it against the stored settings
 * or tier. Card details never pass through Cue.
 */

const me = (req: Request): string => String(req.user?.userId);
const body = (req: Request): Record<string, unknown> => (req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? (req.body as Record<string, unknown>) : {});

function failed(res: Response, what: string, e: unknown): void {
  if (e instanceof NotSetUpError) { res.status(503).json({ success: false, code: 'not-set-up', message: `${SELLING_NOT_SET_UP}.` }); return; }
  if (e instanceof StripeError) {
    logger.warn(what, { status: e.status, code: e.code, error: e.message });
    res.status(502).json({ success: false, message: 'Stripe did not accept that. Try again in a minute.' });
    return;
  }
  logger.error(what, e as Error);
  res.status(500).json({ success: false, message: 'Something went wrong. Try again.' });
}

const guard = (what: string, fn: (req: Request, res: Response) => Promise<void>) => async (req: Request, res: Response): Promise<void> => {
  try { await fn(req, res); } catch (e) { failed(res, what, e); }
};

const refuse = (res: Response, status: number, message: string) => res.status(status).json({ success: false, message });

/** GET /api/money/settings */
export const getSettings = guard('Money settings read failed', async (req, res) => { res.json({ success: true, settings: await settingsView(me(req)) }); });

/** PATCH /api/money/settings {tips?, members?} */
export const patchSettings = guard('Money settings save failed', async (req, res) => {
  const out = await updateSettings(me(req), req.body);
  if (typeof out === 'string') { refuse(res, 400, out); return; }
  res.json({ success: true, settings: out });
});

/** GET /api/money/tips?before= */
export const getTips = guard('Tips read failed', async (req, res) => {
  const before = Number(req.query.before);
  res.json({ success: true, ...(await tipsOf(me(req), Number.isFinite(before) && before > 0 ? before : undefined)) });
});

/** POST /api/money/tips/:id/refund */
export const postTipRefund = guard('Tip refund failed', async (req, res) => {
  const out = await refundTipOf(me(req), String(req.params.id));
  if (!out.ok) { refuse(res, out.status, out.message); return; }
  res.json({ success: true, refund: out.status });
});

/** GET /api/money/tiers */
export const getTiers = guard('Tiers read failed', async (req, res) => { res.json({ success: true, tiers: await tiersOf(me(req)) }); });

/** POST /api/money/tiers {name, price, currency, perks} */
export const postTier = guard('Tier create failed', async (req, res) => {
  const out = await createTier(me(req), req.body);
  if (typeof out === 'string') { refuse(res, 400, out); return; }
  res.status(201).json({ success: true, tier: out });
});

/** PATCH /api/money/tiers/:id {name?, price?, currency?, perks?, archived?} */
export const patchTier = guard('Tier save failed', async (req, res) => {
  const out = await updateTier(me(req), String(req.params.id), req.body);
  if (out === null) { refuse(res, 404, 'Tier not found.'); return; }
  if (typeof out === 'string') { refuse(res, 400, out); return; }
  res.json({ success: true, tier: out });
});

/** GET /api/money/members */
export const getMembers = guard('Members read failed', async (req, res) => { res.json({ success: true, ...(await membersOf(me(req))) }); });

/** GET /api/money/public/:publicId */
export const getCreatorPage = guard('Creator page read failed', async (req, res) => {
  const look = await creatorPageLook(req.params.publicId, customHostMatch(res));
  const page = look.ok ? await creatorPage(req.params.publicId) : null;
  if (!page) { refuse(res, 404, 'This page does not exist.'); return; }
  res.setHeader('Cache-Control', 'no-store');
  res.json({ success: true, page: { ...page, whiteLabel: look.whiteLabel } });
});

/** On a workspace's custom domain only its members' pages take tips and members (creatorPageLook), as they only open there. */
const servedHere = async (publicId: unknown, res: Response): Promise<boolean> => (await creatorPageLook(publicId, customHostMatch(res))).ok;

/** POST /api/money/public/:publicId/tips {amount, name?, message?, source?} -> {url} */
export const postTip = guard('Tip start failed', async (req, res) => {
  if (!(await servedHere(req.params.publicId, res))) { refuse(res, 404, 'This page does not exist.'); return; }
  const out = await startTip(req.params.publicId, body(req));
  if (!out.ok) { refuse(res, out.status, out.message); return; }
  res.json({ success: true, url: out.url });
});

/** POST /api/money/public/:publicId/members {tierId, email, name?} -> {url, key} */
export const postJoin = guard('Membership start failed', async (req, res) => {
  if (!(await servedHere(req.params.publicId, res))) { refuse(res, 404, 'This page does not exist.'); return; }
  const out = await startJoin(req.params.publicId, body(req));
  if (!out.ok) { refuse(res, out.status, out.message); return; }
  res.setHeader('Cache-Control', 'no-store');
  res.json({ success: true, url: out.url, key: out.key });
});

/** On a custom domain only a creator page or event served there may send its member link. */
async function linkServedHere(b: Record<string, unknown>, res: Response): Promise<boolean> {
  const match = customHostMatch(res);
  if (!match) return true;
  if (b.creator) return servedHere(b.creator, res);
  if (typeof b.webinar !== 'string') return false;
  const w = await findWebinarByPublicId(b.webinar.slice(0, 64));
  const session = w ? await Session.findById(w.sessionId).select('userId projectId').lean<Pick<ISession, 'userId' | 'projectId'>>() : null;
  return Boolean(session) && hostServes(match, await webinarHome(session as Pick<ISession, 'userId' | 'projectId'>));
}

/** POST /api/money/public/link {creator? | webinar?, email}: always the same answer. */
export const postMemberLink = guard('Member link failed', async (req, res) => {
  const b = body(req);
  if (await linkServedHere(b, res)) await emailMemberLink({ creator: b.creator, webinar: b.webinar }, b.email);
  res.json({ success: true, message: 'If that address has a membership, its member link is on the way.' });
});

/** GET /api/money/member/:key */
export const getMember = guard('Member page read failed', async (req, res) => {
  const view = await memberView(req.params.key);
  if (!view) { refuse(res, 404, 'This member link does not work.'); return; }
  res.setHeader('Cache-Control', 'no-store');
  res.json({ success: true, member: view });
});

const cancelTo = (cancel: boolean) => guard('Member cancel failed', async (req, res) => {
  const out = await setCancel(req.params.key, cancel);
  if (!out.ok) { refuse(res, out.status, out.message); return; }
  res.json({ success: true, member: out.value });
});

/** POST /api/money/member/:key/cancel and /keep: one click each. */
export const postMemberCancel = cancelTo(true);
export const postMemberKeep = cancelTo(false);

/** POST /api/money/member/:key/portal -> {url} (Stripe's customer portal on the creator's account). */
export const postMemberPortal = guard('Member portal failed', async (req, res) => {
  const out = await portalLink(req.params.key);
  if (!out.ok) { refuse(res, out.status, out.message); return; }
  res.json({ success: true, url: out.value });
});

/** POST /api/money/member/:key/watch/:publicId -> {watchUrl} */
export const postMemberWatch = guard('Member watch failed', async (req, res) => {
  const out = await memberWatch(req.params.key, req.params.publicId);
  if (!out.ok) { refuse(res, out.status, out.message); return; }
  res.setHeader('Cache-Control', 'no-store');
  res.json({ success: true, watchUrl: out.value });
});
