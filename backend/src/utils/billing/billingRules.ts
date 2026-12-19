import { planOfPrice, type BillingInterval, type BillingSource, type PaidPlanId } from '../../config/billing';
import type { PlanId } from '../../config/plans';
import type { CheckoutSnap, InvoiceSnap, SubscriptionSnap } from './stripeObjects';

/**
 * The billing state machine, pure. One account (the payer; a workspace's
 * seats and limits follow its owner's plan) holds at most one current
 * subscription. Statuses Cue keeps: active, trialing, past_due, canceled,
 * plus incomplete / unpaid / paused, which never grant a paid plan.
 *
 * Effective plan:
 *  - no subscription status on record: the plan stored on the account (Free,
 *    or one set by hand), so nobody changes plan while payments are not set up;
 *  - active or trialing: the subscription's plan;
 *  - past_due: the subscription's plan until `graceDays` after the first
 *    failed payment, then Free;
 *  - anything else (canceled, unpaid, incomplete, paused): Free.
 */

export type BillingStatus = 'active' | 'trialing' | 'past_due' | 'canceled' | 'incomplete' | 'unpaid' | 'paused';

export interface BillingState {
  customerId?: string;
  subscriptionId?: string;
  itemId?: string;
  plan?: PaidPlanId;
  interval?: BillingInterval;
  status?: BillingStatus;
  currentPeriodEnd?: Date;
  cancelAtPeriodEnd?: boolean;
  trialEnd?: Date;
  /** Set once a subscription has trialled: a second checkout gets no trial. */
  trialUsed?: boolean;
  /** First failed payment of the current past-due stretch; the grace period counts from here. */
  pastDueSince?: Date;
  /** When the person was told a payment failed (once per past-due stretch). */
  failureNotifiedAt?: Date;
  /** When the account was told its grace ended and it moved to Free (once per stretch). */
  graceEndedAt?: Date;
  /** `created` of the newest subscription event applied, so an older one arriving late is ignored. */
  eventAt?: Date;
  /** The price per period in the smallest currency unit (Stripe's list amount, before tax and discounts) and its currency. */
  amount?: number;
  currency?: string;
}

export type Notice =
  | { kind: 'started'; plan: PaidPlanId; trialEnd?: Date }
  | { kind: 'changed'; from: PaidPlanId; to: PaidPlanId }
  | { kind: 'payment_failed'; graceEnds: Date; hostedUrl?: string }
  | { kind: 'recovered' }
  | { kind: 'canceled'; plan?: PaidPlanId }
  | { kind: 'downgraded'; plan?: PaidPlanId }
  /** Cancelled at the end of the period (in Settings or Stripe's portal): the plan runs until `endsAt`. */
  | { kind: 'cancel_scheduled'; plan?: PaidPlanId; endsAt?: Date }
  /** A scheduled cancel was undone: the plan renews as before. */
  | { kind: 'reactivated'; plan?: PaidPlanId; renewsAt?: Date }
  /** Sent before each renewal by the reminder pass (services/billing/renewalReminders.ts), never by an event. */
  | { kind: 'renewal_reminder'; plan?: PaidPlanId; interval?: BillingInterval; renewsAt: Date; amount?: Money }
  | { kind: 'trial_ending'; plan?: PaidPlanId; trialEnd: Date; amount?: Money };

/** An amount in the smallest unit of `currency`; `estimate` when it is the list price, not Stripe's preview of the invoice. */
export interface Money { cents: number; currency: string; estimate?: boolean }

export interface Step { next: BillingState; notices: Notice[]; changed: boolean }

const DAY = 86_400_000;
const LIVE: ReadonlySet<BillingStatus> = new Set(['active', 'trialing', 'past_due']);

export function mapStatus(stripeStatus: string): BillingStatus {
  switch (stripeStatus) {
    case 'active': case 'trialing': case 'past_due': case 'canceled': case 'unpaid': case 'paused': case 'incomplete':
      return stripeStatus;
    case 'incomplete_expired': return 'canceled';
    default: return 'incomplete';
  }
}

export const isLive = (s: BillingState | undefined): boolean => Boolean(s?.status && LIVE.has(s.status));

export function graceEnds(state: BillingState, graceDays: number): Date | null {
  return state.status === 'past_due' && state.pastDueSince ? new Date(state.pastDueSince.getTime() + graceDays * DAY) : null;
}

export function graceOver(state: BillingState, graceDays: number, now: Date): boolean {
  const end = graceEnds(state, graceDays);
  return end !== null && now.getTime() >= end.getTime();
}

export function effectivePlanId(stored: PlanId | undefined, state: BillingState | undefined, graceDays: number, now: Date): PlanId {
  if (!state?.status) return stored ?? 'free';
  if (!state.plan) return stored ?? 'free';
  if (state.status === 'active' || state.status === 'trialing') return state.plan;
  if (state.status === 'past_due') return graceOver(state, graceDays, now) ? 'free' : state.plan;
  return 'free';
}

function startNotice(prev: BillingState, next: BillingState): Notice[] {
  const wasLive = isLive(prev) && prev.subscriptionId === next.subscriptionId;
  if (!wasLive && (next.status === 'active' || next.status === 'trialing') && next.plan) {
    return [{ kind: 'started', plan: next.plan, ...(next.status === 'trialing' && next.trialEnd ? { trialEnd: next.trialEnd } : {}) }];
  }
  if (wasLive && prev.plan && next.plan && prev.plan !== next.plan && isLive(next)) return [{ kind: 'changed', from: prev.plan, to: next.plan }];
  return [];
}

/**
 * A cancel set or undone on the same live subscription (Settings, or Stripe's
 * portal). A plan change also clears a pending cancel; its own email says so.
 */
function cancelNotice(prev: BillingState, next: BillingState, otherSub: boolean): Notice[] {
  if (otherSub || !isLive(prev) || !isLive(next)) return [];
  if (!prev.cancelAtPeriodEnd && next.cancelAtPeriodEnd) return [{ kind: 'cancel_scheduled', plan: next.plan, endsAt: next.currentPeriodEnd }];
  if (prev.cancelAtPeriodEnd && !next.cancelAtPeriodEnd && prev.plan === next.plan) return [{ kind: 'reactivated', plan: next.plan, renewsAt: next.currentPeriodEnd }];
  return [];
}

/** customer.subscription.created / updated / deleted. */
export function applySubscription(prev: BillingState, sub: SubscriptionSnap, eventCreated: number, cfg: BillingSource, now: Date): Step {
  const at = new Date(eventCreated * 1000);
  const otherSub = prev.subscriptionId && prev.subscriptionId !== sub.id;
  // A different subscription ending (an old one) never touches the current live one.
  if (otherSub && isLive(prev) && !LIVE.has(mapStatus(sub.status))) return { next: prev, notices: [], changed: false };
  if (!otherSub && prev.eventAt && at.getTime() < prev.eventAt.getTime()) return { next: prev, notices: [], changed: false };

  const status = mapStatus(sub.status);
  const price = planOfPrice(cfg, sub.priceId);
  const next: BillingState = {
    ...prev,
    customerId: sub.customerId ?? prev.customerId,
    subscriptionId: sub.id,
    itemId: sub.itemId ?? prev.itemId,
    plan: price?.plan ?? (otherSub ? undefined : prev.plan),
    interval: price?.interval ?? (otherSub ? undefined : prev.interval),
    status,
    currentPeriodEnd: sub.currentPeriodEnd,
    cancelAtPeriodEnd: sub.cancelAtPeriodEnd,
    trialEnd: sub.trialEnd,
    amount: sub.amount ?? (otherSub ? undefined : prev.amount),
    currency: sub.currency ?? (otherSub ? undefined : prev.currency),
    trialUsed: prev.trialUsed || status === 'trialing' || Boolean(sub.trialEnd),
    eventAt: at,
  };
  if (status === 'past_due') next.pastDueSince = (!otherSub && prev.pastDueSince) || now;
  else { next.pastDueSince = undefined; next.graceEndedAt = undefined; next.failureNotifiedAt = undefined; }

  const notices: Notice[] = [...startNotice(prev, next), ...cancelNotice(prev, next, Boolean(otherSub))];
  if (status === 'canceled' && prev.status !== 'canceled' && !otherSub) notices.push({ kind: 'canceled', plan: prev.plan });
  if (prev.status === 'past_due' && (status === 'active' || status === 'trialing') && !otherSub) notices.push({ kind: 'recovered' });
  return { next, notices, changed: true };
}

/** checkout.session.completed: links the customer and the new subscription to the account. */
export function applyCheckout(prev: BillingState, s: CheckoutSnap): Step {
  if (s.mode && s.mode !== 'subscription') return { next: prev, notices: [], changed: false };
  const next: BillingState = { ...prev, customerId: s.customerId ?? prev.customerId };
  // Keep a live subscription's id; a fresh checkout replaces an ended one.
  if (s.subscriptionId && (!isLive(prev) || !prev.subscriptionId)) next.subscriptionId = s.subscriptionId;
  const changed = next.customerId !== prev.customerId || next.subscriptionId !== prev.subscriptionId;
  return { next, notices: [], changed };
}

const forCurrent = (prev: BillingState, inv: InvoiceSnap) => Boolean(inv.subscriptionId && inv.subscriptionId === prev.subscriptionId);

/** invoice.paid: a past-due subscription is current again. */
export function applyInvoicePaid(prev: BillingState, inv: InvoiceSnap): Step {
  if (!forCurrent(prev, inv) || prev.status !== 'past_due') return { next: prev, notices: [], changed: false };
  return { next: { ...prev, status: 'active', pastDueSince: undefined, graceEndedAt: undefined, failureNotifiedAt: undefined }, notices: [{ kind: 'recovered' }], changed: true };
}

/** invoice.payment_failed: past due; the grace period starts at the first failure and the person is told once. */
export function applyPaymentFailed(prev: BillingState, inv: InvoiceSnap, graceDays: number, now: Date): Step {
  if (!forCurrent(prev, inv)) return { next: prev, notices: [], changed: false };
  if (prev.status && !LIVE.has(prev.status)) return { next: prev, notices: [], changed: false };
  const since = prev.status === 'past_due' && prev.pastDueSince ? prev.pastDueSince : now;
  const tell = !prev.failureNotifiedAt;
  const next: BillingState = { ...prev, status: 'past_due', pastDueSince: since, failureNotifiedAt: prev.failureNotifiedAt ?? now };
  const end = graceEnds(next, graceDays) ?? now;
  return { next, notices: tell ? [{ kind: 'payment_failed', graceEnds: end, ...(inv.hostedUrl ? { hostedUrl: inv.hostedUrl } : {}) }] : [], changed: true };
}

/** The sweep: a past-due account whose grace has run out is told once that it is on Free now. */
export function applyGraceSweep(prev: BillingState, graceDays: number, now: Date): Step {
  if (!graceOver(prev, graceDays, now) || prev.graceEndedAt) return { next: prev, notices: [], changed: false };
  return { next: { ...prev, graceEndedAt: now }, notices: [{ kind: 'downgraded', plan: prev.plan }], changed: true };
}
