import { assertWritable } from '../../startup/readOnlyGuard';
import type { BillingInterval, PaidPlanId } from '../../config/billing';

/**
 * Stripe's REST API with fetch (no SDK dependency). Stripe takes
 * form-encoded bodies with bracketed keys (`line_items[0][price]=...`) and a
 * Bearer secret key; every POST carries an Idempotency-Key so a retried
 * request never makes a second session or change. The body builders are
 * pure and checked (`__checks__/billing-api.check.ts`, stubbed fetch).
 */

export const STRIPE_API = 'https://api.stripe.com';

export type FormValue = string | number | boolean | undefined | null | FormParams | FormValue[];
export interface FormParams { [key: string]: FormValue }

function flatten(prefix: string, value: FormValue, out: [string, string][]): void {
  if (value === undefined || value === null) return;
  if (Array.isArray(value)) { value.forEach((v, i) => flatten(`${prefix}[${i}]`, v, out)); return; }
  if (typeof value === 'object') { for (const [k, v] of Object.entries(value)) flatten(prefix ? `${prefix}[${k}]` : k, v, out); return; }
  out.push([prefix, String(value)]);
}

export function formEncode(params: FormParams): string {
  const pairs: [string, string][] = [];
  flatten('', params, pairs);
  return pairs.map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`).join('&');
}

export class StripeError extends Error {
  readonly status: number;
  readonly code?: string;
  constructor(status: number, message: string, code?: string) {
    super(message);
    this.name = 'StripeError';
    this.status = status;
    this.code = code;
  }
}

export type FetchLike = (url: string, init: { method: string; headers: Record<string, string>; body?: string; signal?: AbortSignal }) => Promise<{ ok: boolean; status: number; json: () => Promise<unknown> }>;

/** `account` makes the call on a connected account (the Stripe-Account header), e.g. a creator's ticket checkout. */
export interface StripeClient { secretKey: string; fetch: FetchLike; timeoutMs?: number; account?: string }

export async function stripeRequest(client: StripeClient, method: 'GET' | 'POST' | 'DELETE', path: string, params: FormParams = {}, idempotencyKey?: string): Promise<Record<string, unknown>> {
  assertWritable('Stripe call');
  const body = formEncode(params);
  const query = method === 'POST' || !body ? '' : `?${body}`;
  const headers: Record<string, string> = { Authorization: `Bearer ${client.secretKey}` };
  if (method === 'POST') headers['Content-Type'] = 'application/x-www-form-urlencoded';
  if (method === 'POST' && idempotencyKey) headers['Idempotency-Key'] = idempotencyKey;
  if (client.account) headers['Stripe-Account'] = client.account;
  const res = await client.fetch(`${STRIPE_API}${path}${query}`, {
    method, headers, ...(method === 'POST' ? { body } : {}), signal: AbortSignal.timeout(client.timeoutMs ?? 20_000),
  });
  const data = await res.json().catch(() => null);
  const rec = typeof data === 'object' && data !== null ? (data as Record<string, unknown>) : {};
  if (!res.ok) {
    const err = typeof rec.error === 'object' && rec.error !== null ? (rec.error as Record<string, unknown>) : {};
    throw new StripeError(res.status, typeof err.message === 'string' ? err.message : 'Stripe request failed', typeof err.code === 'string' ? err.code : undefined);
  }
  return rec;
}

export interface CheckoutInput {
  userId: string;
  email: string;
  customerId?: string;
  priceId: string;
  plan: PaidPlanId;
  interval: BillingInterval;
  trialDays: number;
  successUrl: string;
  cancelUrl: string;
}

/** Checkout Session in subscription mode: automatic tax, promotion codes, a trial when configured and not used before. */
export function checkoutParams(i: CheckoutInput): FormParams {
  return {
    mode: 'subscription',
    line_items: [{ price: i.priceId, quantity: 1 }],
    success_url: i.successUrl,
    cancel_url: i.cancelUrl,
    client_reference_id: i.userId,
    ...(i.customerId ? { customer: i.customerId, customer_update: { address: 'auto', name: 'auto' } } : { customer_email: i.email }),
    automatic_tax: { enabled: true },
    tax_id_collection: { enabled: true },
    billing_address_collection: 'required',
    allow_promotion_codes: true,
    metadata: { userId: i.userId, plan: i.plan, interval: i.interval },
    subscription_data: {
      metadata: { userId: i.userId },
      ...(i.trialDays > 0 ? { trial_period_days: i.trialDays } : {}),
    },
  };
}

export function portalParams(customerId: string, returnUrl: string, configuration?: string): FormParams {
  return { customer: customerId, return_url: returnUrl, ...(configuration ? { configuration } : {}) };
}

/**
 * Moving a live subscription to another price. Up: charged the prorated
 * difference now (`always_invoice`), refused when the card fails so the plan
 * only changes once paid. Down: credit carried to the next invoice
 * (`create_prorations`). Choosing a plan also undoes a pending cancel.
 */
export function changePlanParams(itemId: string, priceId: string, upgrade: boolean): FormParams {
  return {
    items: [{ id: itemId, price: priceId }],
    proration_behavior: upgrade ? 'always_invoice' : 'create_prorations',
    payment_behavior: upgrade ? 'error_if_incomplete' : 'allow_incomplete',
    cancel_at_period_end: false,
  };
}

const str = (v: unknown): string | undefined => (typeof v === 'string' && v ? v : undefined);

export async function createCheckoutSession(client: StripeClient, input: CheckoutInput, idempotencyKey: string): Promise<string> {
  const r = await stripeRequest(client, 'POST', '/v1/checkout/sessions', checkoutParams(input), idempotencyKey);
  const url = str(r.url);
  if (!url) throw new StripeError(502, 'Stripe gave no checkout address');
  return url;
}

export async function createPortalSession(client: StripeClient, customerId: string, returnUrl: string, configuration: string | undefined, idempotencyKey: string): Promise<string> {
  const r = await stripeRequest(client, 'POST', '/v1/billing_portal/sessions', portalParams(customerId, returnUrl, configuration), idempotencyKey);
  const url = str(r.url);
  if (!url) throw new StripeError(502, 'Stripe gave no portal address');
  return url;
}

export async function changeSubscriptionPrice(client: StripeClient, subscriptionId: string, itemId: string, priceId: string, upgrade: boolean, idempotencyKey: string): Promise<void> {
  await stripeRequest(client, 'POST', `/v1/subscriptions/${encodeURIComponent(subscriptionId)}`, changePlanParams(itemId, priceId, upgrade), idempotencyKey);
}

/** Ends the subscription at once (account deletion). An already-ended one counts as done. */
export async function cancelSubscriptionNow(client: StripeClient, subscriptionId: string): Promise<void> {
  try {
    await stripeRequest(client, 'DELETE', `/v1/subscriptions/${encodeURIComponent(subscriptionId)}`);
  } catch (e) {
    if (e instanceof StripeError && (e.status === 404 || e.code === 'resource_missing')) return;
    throw e;
  }
}

/** Stripe's reasons for `cancellation_details.feedback`; the one optional "why" in Settings maps onto them. */
export const CANCEL_FEEDBACK = ['too_expensive', 'unused', 'missing_features', 'switched_service', 'too_complex', 'low_quality', 'customer_service', 'other'] as const;
export type CancelFeedback = (typeof CANCEL_FEEDBACK)[number];
export const isCancelFeedback = (v: unknown): v is CancelFeedback => typeof v === 'string' && (CANCEL_FEEDBACK as readonly string[]).includes(v);

/** Cancel at the end of the period (true) or undo that (false). */
export function cancelAtPeriodEndParams(cancel: boolean, feedback?: CancelFeedback): FormParams {
  return { cancel_at_period_end: cancel, ...(cancel && feedback ? { cancellation_details: { feedback } } : {}) };
}

/** Answers the subscription as Stripe now has it. */
export async function setCancelAtPeriodEnd(client: StripeClient, subscriptionId: string, cancel: boolean, feedback: CancelFeedback | undefined, idempotencyKey: string): Promise<Record<string, unknown>> {
  return stripeRequest(client, 'POST', `/v1/subscriptions/${encodeURIComponent(subscriptionId)}`, cancelAtPeriodEndParams(cancel, feedback), idempotencyKey);
}

/** What the next invoice of a subscription will charge (tax and discounts included), or null when Stripe cannot say. */
export async function previewNextInvoice(client: StripeClient, customerId: string, subscriptionId: string): Promise<{ cents: number; currency: string } | null> {
  const r = await stripeRequest(client, 'POST', '/v1/invoices/create_preview', { customer: customerId, subscription: subscriptionId }, `preview-${subscriptionId}-${Date.now()}`);
  const cents = typeof r.amount_due === 'number' ? r.amount_due : typeof r.total === 'number' ? r.total : null;
  const currency = str(r.currency);
  return cents !== null && currency ? { cents, currency } : null;
}
