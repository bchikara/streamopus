import { INTERVALS, NOT_SET_UP, PAID_PLANS, priceIdFor, type BillingConfig, type BillingInterval, type PaidPlanId } from '../../config/billing';
import type { PlanId } from '../../config/plans';
import { effectivePlanId, graceEnds, type BillingState } from './billingRules';

/** What GET /api/billing says about the account's plan and subscription. Pure. */

export interface BillingSummary {
  configured: boolean;
  message?: string;
  effectivePlan: PlanId;
  subscription: null | {
    plan?: PaidPlanId; interval?: BillingInterval; status?: string;
    currentPeriodEnd?: Date; cancelAtPeriodEnd?: boolean; trialEnd?: Date; graceEnds?: Date | null;
  };
  canManage: boolean;
  /** Which paid plans and intervals can be bought on this server. */
  offered: Record<PaidPlanId, BillingInterval[]>;
}

export function summarize(cfg: BillingConfig, u: { plan?: PlanId; billing?: BillingState }, now: Date): BillingSummary {
  const b = u.billing;
  const offered = Object.fromEntries(PAID_PLANS.map((p) => [p, cfg.configured ? INTERVALS.filter((i) => priceIdFor(cfg, p, i)) : []])) as Record<PaidPlanId, BillingInterval[]>;
  return {
    configured: cfg.configured,
    ...(cfg.configured ? {} : { message: NOT_SET_UP }),
    effectivePlan: effectivePlanId(u.plan, b, cfg.graceDays, now),
    subscription: b?.status ? {
      plan: b.plan, interval: b.interval, status: b.status, currentPeriodEnd: b.currentPeriodEnd,
      cancelAtPeriodEnd: b.cancelAtPeriodEnd, trialEnd: b.trialEnd, graceEnds: b ? graceEnds(b, cfg.graceDays) : null,
    } : null,
    canManage: cfg.configured && Boolean(b?.customerId),
    offered,
  };
}

