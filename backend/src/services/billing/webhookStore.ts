import mongoose from 'mongoose';
import { billingConfig, type BillingSource } from '../../config/billing';
import { env } from '../../config/env';
import type { PlanId } from '../../config/plans';
import { BILLING_EVENT_TTL_DAYS, BillingEvent } from '../../models/BillingEvent';
import User from '../../models/User';
import { applyGraceSweep, effectivePlanId, type BillingState, type Notice } from '../../utils/billing/billingRules';
import type { StripeEvent } from '../../utils/billing/stripeObjects';
import { logger } from '../../utils/logger';
import { PLAN_IDS } from '../../utils/analytics/catalogue';
import { track } from '../analytics/track';
import { sendEmail } from '../emailService';
import { billingKind, billingLinksFor, billingMail, type BillingLinks } from './billingEmails';
import type { AccountQuery, BillingAccount, EventRecord, WebhookDeps } from './webhook';

/** The database side of the webhook (services/billing/webhook.ts) and the grace-period sweep. */

const RECLAIM_MS = 5 * 60_000;
const DAY = 86_400_000;

export const billingLinks = (): BillingLinks => billingLinksFor(env.FRONTEND_URL.split(',')[0].trim());

/** Exported for the Connect webhook too (services/payments/connectWebhook.ts): one idempotency table for every Stripe event. */
export async function claim(e: Pick<StripeEvent, 'id' | 'type' | 'created'>): Promise<boolean> {
  const now = new Date();
  try {
    await BillingEvent.create({ eventId: e.id, type: e.type, state: 'processing', claimedAt: now, stripeCreated: new Date(e.created * 1000), purgeAt: new Date(now.getTime() + BILLING_EVENT_TTL_DAYS * DAY) });
    return true;
  } catch (error) {
    if ((error as { code?: number }).code !== 11000) throw error;
    // A claim left by a crash mid-way may be taken again after a few minutes.
    const r = await BillingEvent.updateOne({ eventId: e.id, state: 'processing', claimedAt: { $lt: new Date(now.getTime() - RECLAIM_MS) } }, { $set: { claimedAt: now } });
    return r.modifiedCount === 1;
  }
}

export async function finish(e: Pick<StripeEvent, 'id'>, r: EventRecord): Promise<void> {
  const userId = r.userId && mongoose.Types.ObjectId.isValid(r.userId) ? new mongoose.Types.ObjectId(r.userId) : undefined;
  await BillingEvent.updateOne({ eventId: e.id }, { $set: { state: r.state, summary: r.summary.slice(0, 300), ...(userId ? { userId } : {}), ...(r.customerId ? { customerId: r.customerId } : {}), ...(r.subscriptionId ? { subscriptionId: r.subscriptionId } : {}) } });
}

export async function release(eventId: string): Promise<void> {
  await BillingEvent.deleteOne({ eventId, state: 'processing' });
}

interface UserRow { _id: mongoose.Types.ObjectId; email?: string; name?: string; plan?: PlanId; provider?: string; billing?: BillingState }

const toAccount = (u: UserRow): BillingAccount => ({ userId: String(u._id), email: u.provider === 'guest' ? undefined : u.email, name: u.name, plan: u.plan, billing: u.billing ?? {} });

export async function findAccount(q: AccountQuery): Promise<BillingAccount | null> {
  const tries: Record<string, unknown>[] = [];
  if (q.userId && mongoose.Types.ObjectId.isValid(q.userId)) tries.push({ _id: new mongoose.Types.ObjectId(q.userId) });
  if (q.subscriptionId) tries.push({ 'billing.subscriptionId': q.subscriptionId });
  if (q.customerId) tries.push({ 'billing.customerId': q.customerId });
  for (const filter of tries) {
    const u = await User.findOne(filter).select('email name plan provider billing').lean<UserRow>();
    if (u) return toAccount(u);
  }
  return null;
}

/** Drops undefined fields so Mongo stores a clean subdocument (an unset field is removed, not saved as null). */
function clean(b: BillingState): BillingState {
  return Object.fromEntries(Object.entries(b).filter(([, v]) => v !== undefined)) as BillingState;
}

/**
 * The fields of `billing` that differ from `prev` as $set / $unset paths. Stripe
 * sends checkout.session.completed and customer.subscription.created at the
 * same moment; writing the whole subdocument let the one applied second put
 * back the stale fields of the first (found with the test-only fake Stripe).
 */
export function billingDiff(billing: BillingState, prev: BillingState): { set: Record<string, unknown>; unset: Record<string, ''> } {
  const set: Record<string, unknown> = {};
  const unset: Record<string, ''> = {};
  const keys = new Set([...Object.keys(billing), ...Object.keys(prev)]) as Set<keyof BillingState>;
  for (const k of keys) {
    const a = billing[k];
    const b = prev[k];
    const same = a instanceof Date && b instanceof Date ? a.getTime() === b.getTime() : a === b;
    if (same) continue;
    if (a === undefined) unset[`billing.${k}`] = '';
    else set[`billing.${k}`] = a;
  }
  return { set, unset };
}

export async function saveAccount(userId: string, billing: BillingState, plan: PlanId, prev?: BillingState): Promise<void> {
  const _id = new mongoose.Types.ObjectId(userId);
  if (!prev) {
    const before = await User.findOneAndUpdate({ _id }, { $set: { billing: clean(billing), plan } }, { new: false }).select('plan').lean<{ plan?: PlanId }>();
    trackChange(userId, before?.plan, plan, Boolean(before));
    return;
  }
  // Only the changed fields, then the plan worked out from what is stored now (another event may have written in between).
  const d = billingDiff(billing, prev);
  const after = await User.findOneAndUpdate({ _id }, { $set: d.set, ...(Object.keys(d.unset).length ? { $unset: d.unset } : {}) }, { new: true })
    .select('plan billing').lean<{ plan?: PlanId; billing?: BillingState }>();
  if (!after) return;
  const cfg = await billingConfig();
  const target = after.billing?.status ? effectivePlanId(undefined, after.billing, cfg.graceDays, new Date()) : plan;
  if (after.plan === target) return;
  const before = await User.findOneAndUpdate({ _id }, { $set: { plan: target } }, { new: false }).select('plan').lean<{ plan?: PlanId }>();
  trackChange(userId, before?.plan, target, Boolean(before));
}

function trackChange(userId: string, was: PlanId | undefined, now: PlanId, found: boolean): void {
  const from = was ?? 'free';
  if (found && from !== now) track(userId, 'plan_changed', { from, to: now, upgrade: PLAN_IDS.indexOf(now) > PLAN_IDS.indexOf(from) });
}

export async function sendBillingNotices(account: BillingAccount, notices: Notice[]): Promise<void> {
  if (!account.email) return;
  for (const n of notices) {
    const mail = billingMail(n, account.name, billingLinks());
    await sendEmail({ kind: billingKind(n), to: account.email, ...mail }).catch((e: Error) => logger.warn('Billing email not sent', { kind: n.kind, error: e.message }));
  }
}

export async function webhookDeps(): Promise<WebhookDeps> {
  const cfg: BillingSource = await billingConfig();
  return { cfg, now: () => new Date(), claim, finish, release, findAccount, saveAccount, notify: sendBillingNotices };
}

/**
 * Past-due accounts whose grace has run out: the plan stored on the account
 * moves to Free and the person is told once. (planFor already reads Free as
 * soon as the grace ends; this keeps the stored plan and the email in step.)
 * Runs with the retention sweeps.
 */
export async function sweepBillingGrace(now = new Date()): Promise<number> {
  const cfg = await billingConfig();
  const cutoff = new Date(now.getTime() - cfg.graceDays * DAY);
  const rows = await User.find({ 'billing.status': 'past_due', 'billing.pastDueSince': { $lte: cutoff }, 'billing.graceEndedAt': { $exists: false } })
    .select('email name plan provider billing').limit(200).lean<UserRow[]>();
  let moved = 0;
  for (const u of rows) {
    const account = toAccount(u);
    const { next, notices, changed } = applyGraceSweep(account.billing, cfg.graceDays, now);
    if (!changed) continue;
    await saveAccount(account.userId, next, 'free', account.billing);
    await sendBillingNotices(account, notices);
    moved++;
  }
  if (moved) logger.info('Billing: past-due accounts moved to Free after the grace period', { moved, days: cfg.graceDays });
  return moved;
}
