import { Request, Response } from 'express';
import mongoose from 'mongoose';
import { paymentsConfig, SELLING_NOT_SET_UP } from '../config/payments';
import Session from '../models/Session';
import Webinar from '../models/Webinar';
import Registrant from '../models/Registrant';
import { StripeError } from '../services/billing/stripeApi';
import { NotSetUpError, onboardingLink, payoutView } from '../services/payments/payoutAccounts';
import { processConnectEvent } from '../services/payments/connectWebhook';
import { checkoutState, refundAll, refundRegistrant } from '../services/payments/ticketSales';
import { parseConnectEvent } from '../utils/payments/connectEvents';
import { verifyStripeSignature } from '../utils/billing/stripeSignature';
import { logger } from '../utils/logger';
import { webinarHoldByPublicId } from '../services/trust/holds';

/**
 * Creator payouts and ticket sales over REST: the payout account (Settings >
 * Get paid), the Connect webhook, the buyer's landing-page check, and the
 * host's refunds. Nothing here sees card, bank or identity details.
 */

const notSetUp = (res: Response) => res.status(503).json({ success: false, code: 'not-set-up', message: SELLING_NOT_SET_UP });

function failed(res: Response, what: string, e: unknown): void {
  if (e instanceof NotSetUpError) { notSetUp(res); return; }
  if (e instanceof StripeError) {
    logger.warn(what, { status: e.status, code: e.code, error: e.message });
    res.status(502).json({ success: false, message: 'Stripe did not accept that. Try again in a minute.' });
    return;
  }
  logger.error(what, e as Error);
  res.status(500).json({ success: false, message: 'Something went wrong. Try again.' });
}

/** GET /api/payouts[?fresh=1] */
export const getPayouts = async (req: Request, res: Response): Promise<void> => {
  try { res.json({ success: true, payouts: await payoutView(String(req.user?.userId), req.query.fresh === '1') }); } catch (e) { failed(res, 'Payout status failed', e); }
};

/** POST /api/payouts/onboarding { country? } -> { url } (Stripe's hosted onboarding; also "finish" and "update details"). */
export const postOnboarding = async (req: Request, res: Response): Promise<void> => {
  try {
    const country = (req.body as { country?: unknown } | undefined)?.country;
    res.json({ success: true, url: await onboardingLink(String(req.user?.userId), country) });
  } catch (e) { failed(res, 'Payout onboarding link failed', e); }
};

/** POST /api/payments/webhook — Stripe Connect events, raw body (mounted before express.json in server.ts). */
export const connectWebhook = async (req: Request, res: Response): Promise<void> => {
  const cfg = await paymentsConfig();
  if (!cfg.configured) { notSetUp(res); return; }
  const raw = Buffer.isBuffer(req.body) ? req.body : null;
  if (!raw) { res.status(400).json({ success: false, message: 'Expected the raw request body' }); return; }
  const sig = req.headers['stripe-signature'];
  const checked = verifyStripeSignature(raw, typeof sig === 'string' ? sig : undefined, cfg.webhookSecret);
  if (!checked.ok) { logger.warn('Connect webhook refused', { reason: checked.reason }); res.status(400).json({ success: false, message: 'Signature check failed' }); return; }
  let event;
  try { event = parseConnectEvent(JSON.parse(raw.toString('utf8'))); } catch { event = null; }
  if (!event) { res.status(400).json({ success: false, message: 'Not a Stripe event' }); return; }
  try {
    const outcome = await processConnectEvent(event);
    logger.info('Connect event', { id: event.id, type: event.type, outcome });
    res.json({ received: true, outcome });
  } catch (error) {
    logger.error('Connect event failed', { id: event.id, type: event.type, error: (error as Error).message });
    res.status(500).json({ success: false, message: 'Could not apply the event' });
  }
};

const CHECKOUT_ID = /^cs_(test|live)_[A-Za-z0-9]{10,200}$/;

/** POST /api/webinars/public/:publicId/checkout/:checkoutId { key } — the page the buyer returns to; `key` is what its browser kept. */
export const getCheckoutState = async (req: Request, res: Response): Promise<void> => {
  try {
    const id = String(req.params.checkoutId);
    if (!CHECKOUT_ID.test(id)) { res.status(404).json({ success: false, message: 'Unknown payment.' }); return; }
    // Taken down or the host suspended: no watch link handed out (security review 2026-12-10).
    const hold = await webinarHoldByPublicId(String(req.params.publicId).slice(0, 64));
    if (hold) { res.status(hold.status).json({ success: false, code: 'removed', message: hold.message }); return; }
    const s = await checkoutState(String(req.params.publicId).slice(0, 64), id, (req.body as { key?: unknown } | undefined)?.key);
    if (s.status === 'unknown') { res.status(404).json({ success: false, message: 'Unknown payment.' }); return; }
    res.setHeader('Cache-Control', 'no-store');
    res.json({ success: true, status: s.status, ...(s.watchUrl ? { watchUrl: s.watchUrl } : {}) });
  } catch (e) { failed(res, 'Checkout state failed', e); }
};

async function ownWebinar(req: Request) {
  const id = String(req.params.sessionId ?? '');
  if (!mongoose.Types.ObjectId.isValid(id) || !req.user?.userId) return null;
  const session = await Session.findOne({ _id: id, userId: req.user.userId }).select('_id');
  return session ? Webinar.findOne({ sessionId: session._id, userId: req.user.userId }) : null;
}

/** POST /api/webinars/session/:sessionId/registrants/:id/refund — owner only; another host's buyer is 404. */
export const postRefund = async (req: Request, res: Response): Promise<void> => {
  try {
    const w = await ownWebinar(req);
    const rid = String(req.params.id);
    const r = w && mongoose.Types.ObjectId.isValid(rid) ? await Registrant.findOne({ _id: rid, webinarId: w._id }) : null;
    if (!r) { res.status(404).json({ success: false, message: 'Registrant not found' }); return; }
    const out = await refundRegistrant(r);
    if (!out.ok) { res.status(out.status).json({ success: false, message: out.message }); return; }
    res.json({ success: true, refund: out.status });
  } catch (e) { failed(res, 'Refund failed', e); }
};

/** POST /api/webinars/session/:sessionId/refunds — refund every paid ticket (the host is cancelling). */
export const postRefundAll = async (req: Request, res: Response): Promise<void> => {
  try {
    const w = await ownWebinar(req);
    if (!w) { res.status(404).json({ success: false, message: 'Session not found' }); return; }
    res.json({ success: true, ...(await refundAll(w._id as mongoose.Types.ObjectId)) });
  } catch (e) { failed(res, 'Refund all failed', e); }
};
