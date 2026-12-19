import { randomUUID } from 'crypto';
import mongoose from 'mongoose';
import {
  NOT_SET_UP, STUB_SOURCE, billingConfig, priceIdFor,
  type BillingConfig, type BillingInterval, type PaidPlanId,
} from '../../config/billing';
import { env } from '../../config/env';
import { PLANS, type PlanId } from '../../config/plans';
import User from '../../models/User';
import { applySubscription, effectivePlanId, isLive, type BillingState } from '../../utils/billing/billingRules';
import type { Comp } from '../../utils/billing/comp';
import { parseSubscription, type SubscriptionSnap } from '../../utils/billing/stripeObjects';
import { summarize, type BillingSummary } from '../../utils/billing/billingSummary';
import { logger } from '../../utils/logger';
import {
  StripeError, cancelSubscriptionNow, changeSubscriptionPrice, createCheckoutSession, createPortalSession, setCancelAtPeriodEnd,
  type CancelFeedback, type StripeClient,
} from './stripeApi';
import { billingDiff, findAccount, sendBillingNotices } from './webhookStore';
import { fakeStripeFetch } from './stub/fakeStripe';

/**
 * What the Billing page and its buttons do: the summary (plan, status,
 * renewal, offered prices), Upgrade (Checkout for a first subscription, a
 * prorated price change for a live one), Manage billing (Customer Portal:
 * cancel, card, invoices), and cancelling on account deletion. Every Stripe
 * call is guarded: with payments not set up nothing is sent.
 */

export class BillingRefusal extends Error {
  readonly status: number;
  constructor(status: number, message: string) { super(message); this.name = 'BillingRefusal'; this.status = status; }
}

/** The stub keys (BILLING_STUB, never in production) are answered by the in-process fake, never sent to Stripe. */
export const stripeClient = (cfg: BillingConfig): StripeClient => ({
  secretKey: cfg.secretKey, fetch: cfg.secretKey === STUB_SOURCE.secretKey ? fakeStripeFetch : (url, init) => fetch(url, init),
});

const appBase = () => env.FRONTEND_URL.split(',')[0].trim();
const settingsUrl = (extra = '') => `${appBase()}/dashboard/settings?s=plan${extra}`;

interface Row { _id: mongoose.Types.ObjectId; email: string; name?: string; plan?: PlanId; provider?: string; billing?: BillingState; comp?: Comp | null; trialEndsAt?: Date }

async function loadUser(userId: string): Promise<Row> {
  const u = mongoose.Types.ObjectId.isValid(userId) ? await User.findById(userId).select('email name plan provider billing comp trialEndsAt').lean<Row>() : null;
  if (!u) throw new BillingRefusal(404, 'Account not found');
  return u;
}

export async function billingSummary(userId: string): Promise<BillingSummary> {
  const [cfg, u] = await Promise.all([billingConfig(), loadUser(userId)]);
  return summarize(cfg, u, new Date());
}

async function readyConfig(): Promise<BillingConfig> {
  const cfg = await billingConfig();
  if (!cfg.configured) throw new BillingRefusal(503, NOT_SET_UP);
  return cfg;
}

const rank = (p: PlanId) => PLANS[p].price;

/** Upgrade or change plan: a Checkout address for a first subscription, or the change applied to the live one. */
export async function startCheckout(userId: string, plan: PaidPlanId, interval: BillingInterval): Promise<{ url?: string; changed?: boolean }> {
  const cfg = await readyConfig();
  const priceId = priceIdFor(cfg, plan, interval);
  if (!priceId) throw new BillingRefusal(400, 'That plan is not offered yet');
  const u = await loadUser(userId);
  if (u.provider === 'guest') throw new BillingRefusal(403, 'Make a full account before choosing a plan');
  const b = u.billing ?? {};
  const client = stripeClient(cfg);
  if (isLive(b) && b.subscriptionId && b.itemId) {
    if (b.plan === plan && b.interval === interval && !b.cancelAtPeriodEnd) throw new BillingRefusal(409, 'You are already on this plan');
    const upgrade = !b.plan || rank(plan) > rank(b.plan) || (rank(plan) === rank(b.plan) && interval === 'year');
    await changeSubscriptionPrice(client, b.subscriptionId, b.itemId, priceId, upgrade, `change-${userId}-${priceId}-${randomUUID()}`);
    return { changed: true };
  }
  const url = await createCheckoutSession(client, {
    userId, email: u.email, customerId: b.customerId, priceId, plan, interval,
    trialDays: b.trialUsed ? 0 : cfg.trialDays,
    successUrl: settingsUrl('&checkout=done'), cancelUrl: settingsUrl('&checkout=cancelled'),
  }, `checkout-${userId}-${randomUUID()}`);
  return { url };
}

/** Manage billing / invoices: a Customer Portal address. */
export async function openPortal(userId: string): Promise<{ url: string }> {
  const cfg = await readyConfig();
  const u = await loadUser(userId);
  if (!u.billing?.customerId) throw new BillingRefusal(409, 'There is no billing to manage yet');
  const url = await createPortalSession(stripeClient(cfg), u.billing.customerId, settingsUrl(), cfg.portalConfig || undefined, `portal-${userId}-${randomUUID()}`);
  return { url };
}

/**
 * Account deletion: a live subscription is cancelled at once so a deleted
 * account is never charged again. Throws (and deletion stops) when Stripe
 * refuses; with payments not set up nothing can be sent, which is logged.
 */
export async function cancelForDeletion(userId: string, billing: BillingState | undefined): Promise<void> {
  if (!billing?.subscriptionId || !isLive(billing)) return;
  const cfg = await billingConfig();
  if (!cfg.secretKey) {
    logger.warn('Account deleted with a live subscription while payments are not set up; cancel it in Stripe', { userId, subscriptionId: billing.subscriptionId });
    return;
  }
  try {
    await cancelSubscriptionNow(stripeClient(cfg), billing.subscriptionId);
  } catch (e) {
    logger.error('Subscription cancel on account deletion failed', { userId, error: (e as Error).message });
    throw new BillingRefusal(502, 'We could not cancel your subscription, so nothing was deleted. Try again in a minute.');
  }
}

export const isStripeError = (e: unknown): e is StripeError => e instanceof StripeError;

/**
 * Cancel at the end of the period, or undo that, from Settings (Netflix and
 * Spotify: one confirm, the plan runs to the date already paid for, one click
 * brings it back). Stripe is told first; its answer is applied at once through
 * the same rules as the webhook, so the page and the confirmation email do not
 * wait for the event, and the event arriving later changes nothing.
 */
export async function setCancel(userId: string, cancel: boolean, feedback?: CancelFeedback): Promise<BillingSummary> {
  const cfg = await readyConfig();
  const u = await loadUser(userId);
  const b = u.billing ?? {};
  if (!isLive(b) || !b.subscriptionId) throw new BillingRefusal(409, cancel ? 'There is no plan to cancel' : 'There is no plan to bring back');
  if (Boolean(b.cancelAtPeriodEnd) === cancel) return summarize(cfg, u, new Date());
  const raw = await setCancelAtPeriodEnd(stripeClient(cfg), b.subscriptionId, cancel, feedback, `${cancel ? 'cancel' : 'resume'}-${userId}-${b.subscriptionId}-${randomUUID()}`);
  const sub = parseSubscription(raw);
  if (!sub || sub.id !== b.subscriptionId) throw new StripeError(502, 'Stripe answered with another subscription');
  await applyLocally(userId, b, sub, cfg);
  return summarize(cfg, await loadUser(userId), new Date());
}

/** Applies Stripe's answer with the webhook's rules; written only if the cancel flag is still what was read, so a racing event cannot double the email. */
async function applyLocally(userId: string, prev: BillingState, sub: SubscriptionSnap, cfg: BillingConfig): Promise<void> {
  const now = new Date();
  // Keep the newest event time: this answer is not an event, so a real event a moment later must still apply.
  const at = prev.eventAt ? Math.ceil(prev.eventAt.getTime() / 1000) : 0;
  const { next, notices, changed } = applySubscription(prev, sub, at, cfg, now);
  if (!changed) return;
  next.eventAt = prev.eventAt;
  const plan = effectivePlanId(undefined, next, cfg.graceDays, now);
  const filter = { _id: new mongoose.Types.ObjectId(userId), 'billing.subscriptionId': sub.id, 'billing.cancelAtPeriodEnd': prev.cancelAtPeriodEnd ? true : { $ne: true } };
  const d = billingDiff(next, prev);
  const r = await User.updateOne(filter, { $set: { ...d.set, plan }, ...(Object.keys(d.unset).length ? { $unset: d.unset } : {}) });
  if (!r.modifiedCount || !notices.length) return;
  const account = await findAccount({ userId });
  if (account) await sendBillingNotices(account, notices);
}
