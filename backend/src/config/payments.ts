/**
 * Creators selling tickets (services/payments/): Stripe Connect with the
 * platform's secret key and a Connect webhook secret. Without either, selling
 * is "not set up": connecting a payout account and turning on paid tickets
 * answer 503, paid pages say tickets are not on sale, and nobody is charged.
 * Pure: `paymentsConfigFrom` takes the values so checks build any shape.
 */

export interface PaymentsSource {
  secretKey: string;
  webhookSecret: string;
  feePercent: number;
  apiVersion: string;
  /** Cue's share of a tip and of a membership payment (config/moneyEnv.ts; OWNER DECISION). Default 5. */
  tipFeePercent?: number;
  memberFeePercent?: number;
  /** Cue's share of a digital product or pay-per-view sale (config/moneyEnv.ts; OWNER DECISION). Default 5. */
  productFeePercent?: number;
}

export interface PaymentsConfig extends PaymentsSource { configured: boolean }

/** utils/comingSoon.ts wording without the full stop (callers add their own); this file stays import-free. */
export const SELLING_NOT_SET_UP = 'Selling tickets is coming soon to Cue';

export function paymentsConfigFrom(src: PaymentsSource): PaymentsConfig {
  return { ...src, configured: Boolean(src.secretKey && src.webhookSecret) };
}

/** PAYMENTS_STUB (tests only, never production): stub keys answered by services/payments/stub/fakeConnect.ts. */
export const STUB_CONNECT_KEY = 'sk_test_cue_connect_stub';
export const STUB_CONNECT_WEBHOOK = 'whsec_cue_connect_stub';

let cached: PaymentsConfig | null = null;

/** The server's settings (from config/env.ts), loaded lazily so pure checks never read the environment. */
export async function paymentsConfig(): Promise<PaymentsConfig> {
  if (cached) return cached;
  const [{ env }, { moneyEnv }] = await Promise.all([import('./env'), import('./moneyEnv')]);
  const stub = moneyEnv.PAYMENTS_STUB;
  cached = paymentsConfigFrom({
    secretKey: stub ? STUB_CONNECT_KEY : env.STRIPE_SECRET_KEY,
    webhookSecret: stub ? STUB_CONNECT_WEBHOOK : env.STRIPE_CONNECT_WEBHOOK_SECRET,
    feePercent: env.TICKET_FEE_PERCENT,
    apiVersion: env.STRIPE_API_VERSION,
    tipFeePercent: moneyEnv.TIP_FEE_PERCENT,
    memberFeePercent: moneyEnv.MEMBER_FEE_PERCENT,
    productFeePercent: moneyEnv.PRODUCT_FEE_PERCENT,
  });
  return cached;
}

/** Checks swap the configuration (and so the fake Stripe) in and out. */
export function setPaymentsConfigForChecks(cfg: PaymentsConfig | null): void { cached = cfg; }
