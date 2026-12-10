import { randomUUID } from 'node:crypto';
import mongoose from 'mongoose';
import User from '../../models/User';

import { billingConfig, isInterval, isPaidPlan } from '../../config/billing';
import { BillingRefusal, startCheckout, stripeClient } from '../billing/billingAccount';
import { stripeRequest } from '../billing/stripeApi';
import { isLive, type BillingState } from '../../utils/billing/billingRules';
import { COMP_MAX_DAYS } from '../../utils/trustRules';

/**
 * Plan changes staff make from the admin console, through the existing
 * billing code: a live subscription changes price exactly as the person's own
 * Upgrade does (billingAccount.startCheckout, prorated by Stripe); without one,
 * staff "comp" a plan (User.comp, no payment, with an end date), which
 * services/usage.ts planFor honours when it is higher than the paid plan.
 * Refunds go to Stripe (test mode until the owner adds live keys); with
 * payments not set up they answer 503.
 */

export class AdminRefusal extends Error {
  readonly status: number;
  constructor(status: number, message: string) { super(message); this.name = 'AdminRefusal'; this.status = status; }
}

const DAY_MS = 86_400_000;

/** Give (or end, with plan null) a comped plan for up to COMP_MAX_DAYS. Only these fields are written. */
export async function setComp(userId: string, body: { plan?: unknown; days?: unknown; note?: unknown }, staffId: string): Promise<void> {
  if (body.plan === null) { await User.updateOne({ _id: userId }, { $unset: { comp: 1 } }); return; }
  if (!isPaidPlan(body.plan)) throw new AdminRefusal(400, 'Pick Creator, Pro or Business.');
  const days = Number(body.days);
  if (!Number.isInteger(days) || days < 1 || days > COMP_MAX_DAYS) throw new AdminRefusal(400, `Comp for 1 to ${COMP_MAX_DAYS} days.`);
  const note = typeof body.note === 'string' ? body.note.trim().slice(0, 1000) : '';
  const now = new Date();
  const done = await User.updateOne({ _id: userId }, { $set: { comp: { plan: body.plan, until: new Date(now.getTime() + days * DAY_MS), by: new mongoose.Types.ObjectId(staffId), note, at: now } } });
  if (!done.matchedCount) throw new AdminRefusal(404, 'Account not found');
}

/** Change a live subscription's plan with the billing code the person's own Upgrade uses. */
export async function changeSubscription(userId: string, body: { plan?: unknown; interval?: unknown }): Promise<void> {
  if (!isPaidPlan(body.plan) || !isInterval(body.interval)) throw new AdminRefusal(400, 'Pick a paid plan and month or year.');
  const u = await User.findById(userId).select('billing').lean<{ billing?: BillingState }>();
  if (!u) throw new AdminRefusal(404, 'Account not found');
  if (!isLive(u.billing ?? {})) throw new AdminRefusal(409, 'This account has no live subscription. Comp a plan instead, or send them to Upgrade.');
  try {
    await startCheckout(userId, body.plan, body.interval);
  } catch (e) {
    if (e instanceof BillingRefusal) throw new AdminRefusal(e.status, e.message);
    throw e;
  }
}

/**
 * Refund the account's latest charge in full, or `amount` cents of it. Stripe
 * test mode works with test keys; real refunds need the owner's live keys
 * (docs/OWNER_ACTIONS.md).
 */
export async function refundLatest(userId: string, body: { amount?: unknown }): Promise<{ refundId: string; amount: number; currency: string; testMode: boolean }> {
  const cfg = await billingConfig();
  if (!cfg.secretKey) throw new AdminRefusal(503, 'Refunds need Stripe keys. Add test keys to try them; real refunds need the live keys.');
  const u = await User.findById(userId).select('billing.customerId').lean<{ billing?: { customerId?: string } }>();
  if (!u) throw new AdminRefusal(404, 'Account not found');
  if (!u.billing?.customerId) throw new AdminRefusal(409, 'This account has never paid, so there is nothing to refund.');
  const client = stripeClient(cfg);
  const list = await stripeRequest(client, 'GET', '/v1/charges', { customer: u.billing.customerId, limit: 1 });
  const charge = Array.isArray(list.data) ? (list.data[0] as Record<string, unknown> | undefined) : undefined;
  if (!charge || typeof charge.id !== 'string') throw new AdminRefusal(409, 'No charge found for this account.');
  const amount = body.amount === undefined || body.amount === null ? undefined : Number(body.amount);
  if (amount !== undefined && (!Number.isInteger(amount) || amount < 1)) throw new AdminRefusal(400, 'The amount is in cents, a whole number above 0.');
  const refund = await stripeRequest(client, 'POST', '/v1/refunds', { charge: charge.id, ...(amount ? { amount } : {}), reason: 'requested_by_customer' }, `admin-refund-${userId}-${randomUUID()}`);
  return { refundId: String(refund.id), amount: Number(refund.amount), currency: String(refund.currency), testMode: cfg.secretKey.startsWith('sk_test_') };
}
