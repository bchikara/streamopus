import { INTERVALS, PAID_PLANS, priceIdFor, type BillingConfig, type BillingInterval, type PaidPlanId } from '../../config/billing';
import { PAID_PLAN_IDS, PLANS, TRIAL, type Plan } from '../../config/plans';

/**
 * What the public pricing page may say (GET /api/billing/plans): the paid
 * plans exactly as config/plans.ts has them, the 14-day trial (every new
 * account, no card) with its caps, and which intervals can really be bought.
 * The pricing page, Settings and the upgrade dialogs all read this, so none
 * of them can disagree with the limits Cue applies. There is no free plan.
 * Pure.
 */

export interface PublicPlans {
  /** The plans that can be bought: Creator, Pro, Business. */
  plans: Plan[];
  /** Days of the trial every new account starts with (no card). */
  trialDays: number;
  /** The trial's caps and features (config/plans.ts PLANS.trial). */
  trial: Plan;
  /** Days a read-only account's files are kept at least. */
  keepDays: number;
  /** Days a failed payment keeps the plan before the account turns read-only. */
  graceDays: number;
  /** False until payments are set up: the page then says paid plans are coming. */
  configured: boolean;
  offered: Record<PaidPlanId, BillingInterval[]>;
}

export function publicPlans(cfg: BillingConfig): PublicPlans {
  return {
    plans: PAID_PLAN_IDS.map((id) => PLANS[id]),
    trialDays: TRIAL.days,
    trial: PLANS.trial,
    keepDays: TRIAL.keepDays,
    graceDays: cfg.graceDays,
    configured: cfg.configured,
    offered: Object.fromEntries(PAID_PLANS.map((p) => [p, cfg.configured ? INTERVALS.filter((i) => priceIdFor(cfg, p, i)) : []])) as Record<PaidPlanId, BillingInterval[]>,
  };
}
