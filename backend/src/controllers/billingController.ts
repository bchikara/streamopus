import type { Request, Response } from 'express';
import { auditInCurrent } from '../services/audit/auditLog';
import { NOT_SET_UP, billingConfig, isInterval, isPaidPlan } from '../config/billing';
import { PAID_PLAN_IDS, PLANS } from '../config/plans';
import { env } from '../config/env';
import { accessFor } from '../services/billing/entitlements';
import { BillingRefusal, billingSummary, isStripeError, openPortal, setCancel, startCheckout } from '../services/billing/billingAccount';
import { isCancelFeedback } from '../services/billing/stripeApi';
import { publicPlans } from '../utils/billing/publicPlans';
import { processEvent } from '../services/billing/webhook';
import { referralSignal } from '../services/growth/conversion';
import { webhookDeps } from '../services/billing/webhookStore';
import { usageReport } from '../services/usage';
import { parseEvent } from '../utils/billing/stripeObjects';
import { verifyStripeSignature } from '../utils/billing/stripeSignature';
import { logger } from '../utils/logger';

/**
 * Billing (Stripe). GET /api/billing: plan, subscription, usage this month,
 * every plan, and whether payments are set up. POST /api/billing/checkout
 * {plan, interval}: { url } to Stripe Checkout, or { changed } when a live
 * subscription moved plan. POST /api/billing/portal: { url } to the
 * Customer Portal. POST /api/billing/webhook: Stripe events (raw body,
 * mounted in server.ts before the JSON parser).
 */

function fail(res: Response, error: unknown, what: string): void {
  if (error instanceof BillingRefusal) { res.status(error.status).json({ success: false, message: error.message, ...(error.status === 503 ? { notSetUp: true } : {}) }); return; }
  if (isStripeError(error)) {
    logger.warn(`${what}: Stripe refused`, { status: error.status, code: error.code, error: error.message });
    // A card refused on an upgrade is the person's to fix; anything else is ours.
    const card = error.code === 'card_declined' || error.status === 402;
    res.status(card ? 402 : 502).json({ success: false, message: card ? 'Your card was declined. Update it in Manage billing and try again.' : 'Payments are not answering right now. Try again in a minute.' });
    return;
  }
  logger.error(`${what} failed`, error as Error);
  res.status(500).json({ success: false, message: 'Something went wrong on our side' });
}

export const getBilling = async (req: Request, res: Response): Promise<void> => {
  try {
    const userId = String(req.user?.userId);
    const [billing, usage] = await Promise.all([billingSummary(userId), usageReport(userId)]);
    res.json({ success: true, billing, usage, plans: PAID_PLAN_IDS.map((id) => PLANS[id]), trial: PLANS.trial, enforced: env.USAGE_ENFORCE });
  } catch (error) { fail(res, error, 'getBilling'); }
};

export const postCheckout = async (req: Request, res: Response): Promise<void> => {
  const body = (req.body ?? {}) as { plan?: unknown; interval?: unknown };
  if (!isPaidPlan(body.plan) || !isInterval(body.interval)) { res.status(400).json({ success: false, message: 'Choose a paid plan and month or year' }); return; }
  try {
    const out = await startCheckout(String(req.user?.userId), body.plan, body.interval);
    auditInCurrent(String(req.user?.userId), 'billing.checkout', { kind: 'billing', id: String(body.plan), name: 'Plan' }, `${String(body.plan)}, ${String(body.interval)}`);
    res.json({ success: true, ...out });
  } catch (error) { fail(res, error, 'Checkout'); }
};

export const postPortal = async (req: Request, res: Response): Promise<void> => {
  try {
    const portal = await openPortal(String(req.user?.userId));
    auditInCurrent(String(req.user?.userId), 'billing.portal', { kind: 'billing', id: 'portal', name: 'Billing portal' });
    res.json({ success: true, ...portal });
  } catch (error) { fail(res, error, 'Billing portal'); }
};

/** POST /api/billing/cancel {reason?}: cancel at the end of the period; the one optional "why" goes to Stripe's cancellation feedback. */
export const postCancel = async (req: Request, res: Response): Promise<void> => {
  const reason = (req.body as { reason?: unknown } | undefined)?.reason;
  if (reason !== undefined && reason !== null && reason !== '' && !isCancelFeedback(reason)) { res.status(400).json({ success: false, message: 'Unknown reason' }); return; }
  try {
    const billing = await setCancel(String(req.user?.userId), true, isCancelFeedback(reason) ? reason : undefined);
    auditInCurrent(String(req.user?.userId), 'billing.cancelled', { kind: 'billing', id: 'plan', name: 'Plan' }, 'Ends at the end of the period');
    res.json({ success: true, billing });
  } catch (error) { fail(res, error, 'Cancel'); }
};

/** POST /api/billing/reactivate: undo a cancel at the end of the period. */
export const postReactivate = async (req: Request, res: Response): Promise<void> => {
  try {
    const billing = await setCancel(String(req.user?.userId), false);
    auditInCurrent(String(req.user?.userId), 'billing.reactivated', { kind: 'billing', id: 'plan', name: 'Plan' });
    res.json({ success: true, billing });
  } catch (error) { fail(res, error, 'Reactivate'); }
};

/**
 * GET /api/billing/access: the account's trial or read-only state, small and
 * cheap, for the Today banner and the app-wide banner. `enforced` says whether
 * the read-only lock refuses work on this server (USAGE_ENFORCE).
 */
export const getAccess = async (req: Request, res: Response): Promise<void> => {
  try {
    const a = await accessFor(String(req.user?.userId));
    res.json({ success: true, access: { state: a.state, planId: a.planId, trialEndsAt: a.trialEndsAt, daysLeft: a.daysLeft, reason: a.reason, keptUntil: a.keptUntil }, enforced: env.USAGE_ENFORCE });
  } catch (error) { fail(res, error, 'Access'); }
};

/** GET /api/billing/plans (public): every plan from config/plans.ts, the trial and which intervals can be bought. The pricing page reads only this. */
export const getPlans = async (_req: Request, res: Response): Promise<void> => {
  try {
    res.set('Cache-Control', 'public, max-age=300');
    res.json({ success: true, ...publicPlans(await billingConfig()) });
  } catch (error) { fail(res, error, 'Plans'); }
};

/** Stripe → Cue. 400 for a bad signature or body (Stripe shows it), 500 makes Stripe retry later. */
export const stripeWebhook = async (req: Request, res: Response): Promise<void> => {
  const cfg = await billingConfig();
  if (!cfg.configured) { res.status(503).json({ success: false, message: NOT_SET_UP }); return; }
  const raw = Buffer.isBuffer(req.body) ? req.body : null;
  if (!raw) { res.status(400).json({ success: false, message: 'Expected the raw request body' }); return; }
  const sig = req.headers['stripe-signature'];
  const checked = verifyStripeSignature(raw, typeof sig === 'string' ? sig : undefined, cfg.webhookSecret);
  if (!checked.ok) {
    logger.warn('Stripe webhook refused', { reason: checked.reason });
    res.status(400).json({ success: false, message: 'Signature check failed' });
    return;
  }
  let event;
  try { event = parseEvent(JSON.parse(raw.toString('utf8'))); } catch { event = null; }
  if (!event) { res.status(400).json({ success: false, message: 'Not a Stripe event' }); return; }
  try {
    const outcome = await processEvent(event, await webhookDeps());
    // Referral conversions and refunds (services/growth/conversion.ts); never fails the webhook.
    if (outcome !== 'duplicate') await referralSignal(event);
    logger.info('Stripe event', { id: event.id, type: event.type, outcome });
    res.json({ received: true, outcome });
  } catch (error) {
    logger.error('Stripe event failed', { id: event.id, type: event.type, error: (error as Error).message });
    res.status(500).json({ success: false, message: 'Could not apply the event' });
  }
};
