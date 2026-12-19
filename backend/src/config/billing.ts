import type { PlanId } from './plans';
import { comingSoon } from '../utils/comingSoon';

/**
 * Stripe billing settings, read once from config/env.ts. Payments are "set
 * up" only with the secret key, the webhook secret and at least one price;
 * otherwise checkout and the portal answer 503 and everyone keeps the plan
 * they are on. Pure: `billingConfigFrom` takes the values so checks can build
 * any shape without the environment.
 */

export type PaidPlanId = Exclude<PlanId, 'free' | 'trial'>;
export type BillingInterval = 'month' | 'year';

export const PAID_PLANS: readonly PaidPlanId[] = ['creator', 'pro', 'business'];
export const INTERVALS: readonly BillingInterval[] = ['month', 'year'];

export interface BillingSource {
  secretKey: string;
  webhookSecret: string;
  prices: Partial<Record<PaidPlanId, Partial<Record<BillingInterval, string>>>>;
  portalConfig: string;
  trialDays: number;
  graceDays: number;
}

export interface BillingConfig extends BillingSource {
  configured: boolean;
}

/** What a creator reads when this Cue has no payment keys (which ones go to the start-up log and docs, never here). */
export const NOT_SET_UP = comingSoon('Paid plans', true);

export function billingConfigFrom(src: BillingSource): BillingConfig {
  const anyPrice = PAID_PLANS.some((p) => INTERVALS.some((i) => Boolean(src.prices[p]?.[i])));
  return { ...src, configured: Boolean(src.secretKey && src.webhookSecret && anyPrice) };
}

export function priceIdFor(cfg: BillingSource, plan: PaidPlanId, interval: BillingInterval): string | undefined {
  return cfg.prices[plan]?.[interval] || undefined;
}

/** Which plan and interval a Stripe price id stands for, or null for a price this server does not know. */
export function planOfPrice(cfg: BillingSource, priceId: string | undefined): { plan: PaidPlanId; interval: BillingInterval } | null {
  if (!priceId) return null;
  for (const plan of PAID_PLANS) {
    for (const interval of INTERVALS) if (cfg.prices[plan]?.[interval] === priceId) return { plan, interval };
  }
  return null;
}

export const isPaidPlan = (v: unknown): v is PaidPlanId => typeof v === 'string' && (PAID_PLANS as readonly string[]).includes(v);
export const isInterval = (v: unknown): v is BillingInterval => v === 'month' || v === 'year';

/** BILLING_STUB (tests only): stub keys and a price for every plan and interval, answered by services/billing/stub/. */
export const STUB_SOURCE: BillingSource = {
  secretKey: 'sk_test_stub', webhookSecret: 'whsec_stub', portalConfig: '', trialDays: 0, graceDays: 7,
  prices: Object.fromEntries(PAID_PLANS.map((p) => [p, { month: `price_stub_${p}_month`, year: `price_stub_${p}_year` }])),
};

let cached: BillingConfig | null = null;

/** The server's billing settings (from config/env.ts). Imported lazily so pure checks never load the environment. */
export async function billingConfig(): Promise<BillingConfig> {
  if (cached) return cached;
  const { env } = await import('./env');
  if (env.BILLING_STUB) {
    cached = billingConfigFrom({ ...STUB_SOURCE, trialDays: env.STRIPE_TRIAL_DAYS, graceDays: env.BILLING_GRACE_DAYS });
    return cached;
  }
  cached = billingConfigFrom({
    secretKey: env.STRIPE_SECRET_KEY,
    webhookSecret: env.STRIPE_WEBHOOK_SECRET,
    prices: {
      creator: { month: env.STRIPE_PRICE_CREATOR_MONTHLY, year: env.STRIPE_PRICE_CREATOR_YEARLY },
      pro: { month: env.STRIPE_PRICE_PRO_MONTHLY, year: env.STRIPE_PRICE_PRO_YEARLY },
      business: { month: env.STRIPE_PRICE_BUSINESS_MONTHLY, year: env.STRIPE_PRICE_BUSINESS_YEARLY },
    },
    portalConfig: env.STRIPE_PORTAL_CONFIG,
    trialDays: env.STRIPE_TRIAL_DAYS,
    graceDays: env.BILLING_GRACE_DAYS,
  });
  return cached;
}
