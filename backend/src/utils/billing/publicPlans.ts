import { INTERVALS, PAID_PLANS, priceIdFor, type BillingConfig, type BillingInterval, type PaidPlanId } from '../../config/billing';
import { PLANS, type Plan } from '../../config/plans';

/**
 * What the public pricing page may say (GET /api/billing/plans): every plan
 * exactly as config/plans.ts has it, the trial only when one is configured,
 * and which intervals can really be bought. The pricing page and Settings
 * both read this, so the two can never disagree with the limits Cue applies.
 * Pure.
 */

export interface PublicPlans {
  plans: Plan[];
  /** Days of free trial on a first subscription; 0 = no trial, so the page promises none. */
  trialDays: number;
  /** Days a failed payment keeps the plan before the account moves to Free. */
  graceDays: number;
  /** False until payments are set up: the page then says paid plans are coming. */
  configured: boolean;
  offered: Record<PaidPlanId, BillingInterval[]>;
}

export function publicPlans(cfg: BillingConfig): PublicPlans {
  return {
    plans: Object.values(PLANS),
    trialDays: cfg.configured ? cfg.trialDays : 0,
    graceDays: cfg.graceDays,
    configured: cfg.configured,
    offered: Object.fromEntries(PAID_PLANS.map((p) => [p, cfg.configured ? INTERVALS.filter((i) => priceIdFor(cfg, p, i)) : []])) as Record<PaidPlanId, BillingInterval[]>,
  };
}
