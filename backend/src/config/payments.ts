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
}

export interface PaymentsConfig extends PaymentsSource { configured: boolean }

/** utils/comingSoon.ts wording without the full stop (callers add their own); this file stays import-free. */
export const SELLING_NOT_SET_UP = 'Selling tickets is coming soon to Cue';

export function paymentsConfigFrom(src: PaymentsSource): PaymentsConfig {
  return { ...src, configured: Boolean(src.secretKey && src.webhookSecret) };
}

let cached: PaymentsConfig | null = null;

/** The server's settings (from config/env.ts), loaded lazily so pure checks never read the environment. */
export async function paymentsConfig(): Promise<PaymentsConfig> {
  if (cached) return cached;
  const { env } = await import('./env');
  cached = paymentsConfigFrom({
    secretKey: env.STRIPE_SECRET_KEY,
    webhookSecret: env.STRIPE_CONNECT_WEBHOOK_SECRET,
    feePercent: env.TICKET_FEE_PERCENT,
    apiVersion: env.STRIPE_API_VERSION,
  });
  return cached;
}

/** Checks swap the configuration (and so the fake Stripe) in and out. */
export function setPaymentsConfigForChecks(cfg: PaymentsConfig | null): void { cached = cfg; }
