import { INTERVALS, NOT_SET_UP, PAID_PLANS, priceIdFor, type BillingConfig, type BillingInterval, type PaidPlanId } from '../../config/billing';
import type { PlanId } from '../../config/plans';
import { graceEnds, type BillingState } from './billingRules';
import type { Comp } from './comp';
import { accessOf, type AccessState } from './entitlement';

/** What GET /api/billing says about the account's plan and subscription. Pure. */

/** The account's trial or read-only state as screens show it (Today banner, Settings > Plan, upgrade dialogs). */
export interface AccessView {
  state: AccessState;
  planId: PlanId;
  trialEndsAt: Date | null;
  daysLeft: number | null;
  reason: 'trial-ended' | 'plan-ended' | null;
  /** Files are kept at least until this day once read-only. */
  keptUntil: Date | null;
}

export interface BillingSummary {
  configured: boolean;
  message?: string;
  effectivePlan: PlanId;
  access: AccessView;
  subscription: null | {
    plan?: PaidPlanId; interval?: BillingInterval; status?: string;
    currentPeriodEnd?: Date; cancelAtPeriodEnd?: boolean; trialEnd?: Date; graceEnds?: Date | null;
  };
  canManage: boolean;
  /** Which paid plans and intervals can be bought on this server. */
  offered: Record<PaidPlanId, BillingInterval[]>;
}

export interface SummaryAccount { plan?: PlanId; billing?: BillingState; comp?: Comp | null; trialEndsAt?: Date | null }

export function accessView(u: SummaryAccount, graceDays: number, now: Date): AccessView {
  const a = accessOf(u, now, graceDays);
  return { state: a.state, planId: a.planId, trialEndsAt: a.trialEndsAt, daysLeft: a.daysLeft, reason: a.reason, keptUntil: a.keptUntil };
}

export function summarize(cfg: BillingConfig, u: SummaryAccount, now: Date): BillingSummary {
  const b = u.billing;
  const offered = Object.fromEntries(PAID_PLANS.map((p) => [p, cfg.configured ? INTERVALS.filter((i) => priceIdFor(cfg, p, i)) : []])) as Record<PaidPlanId, BillingInterval[]>;
  const access = accessView(u, cfg.graceDays, now);
  return {
    configured: cfg.configured,
    ...(cfg.configured ? {} : { message: NOT_SET_UP }),
    effectivePlan: access.planId,
    access,
    subscription: b?.status ? {
      plan: b.plan, interval: b.interval, status: b.status, currentPeriodEnd: b.currentPeriodEnd,
      cancelAtPeriodEnd: b.cancelAtPeriodEnd, trialEnd: b.trialEnd, graceEnds: b ? graceEnds(b, cfg.graceDays) : null,
    } : null,
    canManage: cfg.configured && Boolean(b?.customerId),
    offered,
  };
}
