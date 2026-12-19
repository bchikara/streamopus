import { PLANS, type PlanId } from './plans';

/**
 * Which plans include white label and custom domains (adv-white-label,
 * adv-cdn-custom). OWNER DECISION (docs/OWNER_ACTIONS.md 3.28): drafted as
 * Business only (2026-12-11), as Vimeo, Wistia and Livestorm keep removing
 * their branding for their top tiers. Kept out of plans.ts so the limit
 * lives in one small file. Applies always, not only with USAGE_ENFORCE:
 * it is a feature, not a usage meter.
 */
export const WHITE_LABEL_PLANS: readonly PlanId[] = (Object.keys(PLANS) as PlanId[]).filter((p) => PLANS[p].whiteLabel);

export const whiteLabelIncluded = (plan: PlanId): boolean => WHITE_LABEL_PLANS.includes(plan);

/** Custom domains a workspace may hold (one public address, Vercel-style; remove it to change it). */
export const MAX_CUSTOM_DOMAINS = 1;

export const PLAN_NOTE = 'White label and custom domains are part of the Business plan.';
