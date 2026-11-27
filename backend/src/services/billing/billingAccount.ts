import { randomUUID } from 'crypto';
import mongoose from 'mongoose';
import {
  NOT_SET_UP, billingConfig, priceIdFor,
  type BillingConfig, type BillingInterval, type PaidPlanId,
} from '../../config/billing';
import { env } from '../../config/env';
import { PLANS, type PlanId } from '../../config/plans';
import User from '../../models/User';
import { isLive, type BillingState } from '../../utils/billing/billingRules';
import { summarize, type BillingSummary } from '../../utils/billing/billingSummary';
import { logger } from '../../utils/logger';
import {
  StripeError, cancelSubscriptionNow, changeSubscriptionPrice, createCheckoutSession, createPortalSession, type StripeClient,
} from './stripeApi';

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

export const stripeClient = (cfg: BillingConfig): StripeClient => ({ secretKey: cfg.secretKey, fetch: (url, init) => fetch(url, init) });

const appBase = () => env.FRONTEND_URL.split(',')[0].trim();
const settingsUrl = (extra = '') => `${appBase()}/dashboard/settings?s=plan${extra}`;

interface Row { _id: mongoose.Types.ObjectId; email: string; name?: string; plan?: PlanId; provider?: string; billing?: BillingState }

async function loadUser(userId: string): Promise<Row> {
  const u = mongoose.Types.ObjectId.isValid(userId) ? await User.findById(userId).select('email name plan provider billing').lean<Row>() : null;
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
