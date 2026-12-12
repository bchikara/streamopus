import { StripeError, stripeRequest, type FormParams, type StripeClient } from '../billing/stripeApi';
import type { ConnectClient } from '../payments/stripeConnect';

/**
 * The Stripe calls for tips and memberships, all made ON the creator's
 * connected account (the Stripe-Account header): direct charges, so the
 * creator is the seller, Stripe's fees come out of their balance and Cue
 * takes its share as an application fee. No payment_method_types (Stripe
 * offers what the creator turned on); no automatic tax (the creator's own
 * tax, OWNER DECISION, config/envGroups/ai.ts). Every write carries an
 * Idempotency-Key. Body builders are pure and checked.
 */

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const obj = (v: unknown): Obj => (isObj(v) ? v : {});
const str = (v: unknown): string | undefined => (typeof v === 'string' && v ? v : undefined);
const num = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);

const on = (c: ConnectClient, account: string): StripeClient => ({ secretKey: c.secretKey, fetch: c.fetch, timeoutMs: c.timeoutMs, account });

export interface TipCheckoutInput {
  tipId: string; creatorName: string; amount: number; currency: string; fee: number;
  expiresAt: number; successUrl: string; cancelUrl: string;
}

export function tipCheckoutParams(i: TipCheckoutInput): FormParams {
  const meta = { kind: 'cue-tip', tipId: i.tipId };
  return {
    mode: 'payment',
    submit_type: 'donate',
    line_items: [{ quantity: 1, price_data: { currency: i.currency, unit_amount: i.amount, product_data: { name: `Tip for ${i.creatorName}`.slice(0, 250) } } }],
    client_reference_id: i.tipId,
    metadata: meta,
    payment_intent_data: { ...(i.fee > 0 && i.fee < i.amount ? { application_fee_amount: i.fee } : {}), metadata: meta },
    expires_at: Math.floor(i.expiresAt / 1000),
    success_url: i.successUrl,
    cancel_url: i.cancelUrl,
  };
}

export interface MemberCheckoutInput {
  membershipId: string; tierName: string; creatorName: string; price: number; currency: string;
  feePercent: number; email: string; expiresAt: number; successUrl: string; cancelUrl: string;
}

/** Subscription mode, monthly, the tier's price inline; Cue's share as application_fee_percent on every invoice. */
export function memberCheckoutParams(i: MemberCheckoutInput): FormParams {
  const meta = { kind: 'cue-member', membershipId: i.membershipId };
  return {
    mode: 'subscription',
    line_items: [{ quantity: 1, price_data: { currency: i.currency, unit_amount: i.price, recurring: { interval: 'month' }, product_data: { name: `${i.tierName} membership: ${i.creatorName}`.slice(0, 250) } } }],
    customer_email: i.email,
    client_reference_id: i.membershipId,
    metadata: meta,
    subscription_data: { metadata: meta, ...(i.feePercent > 0 ? { application_fee_percent: i.feePercent } : {}) },
    expires_at: Math.floor(i.expiresAt / 1000),
    success_url: i.successUrl,
    cancel_url: i.cancelUrl,
  };
}

export interface ProductCheckoutInput {
  purchaseId: string; title: string; creatorName: string; price: number; currency: string; fee: number;
  email: string; expiresAt: number; successUrl: string; cancelUrl: string;
}

/** One-time payment for a product or pay-per-view; the price from the stored product, Cue's share as application_fee_amount. */
export function productCheckoutParams(i: ProductCheckoutInput): FormParams {
  const meta = { kind: 'cue-product', purchaseId: i.purchaseId };
  return {
    mode: 'payment',
    line_items: [{ quantity: 1, price_data: { currency: i.currency, unit_amount: i.price, product_data: { name: `${i.title} (${i.creatorName})`.slice(0, 250) } } }],
    customer_email: i.email,
    client_reference_id: i.purchaseId,
    metadata: meta,
    payment_intent_data: { ...(i.fee > 0 && i.fee < i.price ? { application_fee_amount: i.fee } : {}), metadata: meta },
    expires_at: Math.floor(i.expiresAt / 1000),
    success_url: i.successUrl,
    cancel_url: i.cancelUrl,
  };
}

function created(r: Obj): { id: string; url: string } {
  const id = str(r.id);
  const url = str(r.url);
  if (!id || !url) throw new StripeError(502, 'Stripe gave no checkout address');
  return { id, url };
}

export async function createTipCheckout(c: ConnectClient, account: string, i: TipCheckoutInput): Promise<{ id: string; url: string }> {
  return created(await stripeRequest(on(c, account), 'POST', '/v1/checkout/sessions', tipCheckoutParams(i), `cue-tip-${i.tipId}`));
}

export async function createMemberCheckout(c: ConnectClient, account: string, i: MemberCheckoutInput): Promise<{ id: string; url: string }> {
  return created(await stripeRequest(on(c, account), 'POST', '/v1/checkout/sessions', memberCheckoutParams(i), `cue-member-${i.membershipId}`));
}

export async function createProductCheckout(c: ConnectClient, account: string, i: ProductCheckoutInput): Promise<{ id: string; url: string }> {
  return created(await stripeRequest(on(c, account), 'POST', '/v1/checkout/sessions', productCheckoutParams(i), `cue-product-${i.purchaseId}`));
}

/** Refunds a whole purchase and returns Cue's fee with it. */
export async function refundPurchase(c: ConnectClient, account: string, paymentIntentId: string, purchaseId: string): Promise<string> {
  const r = await stripeRequest(on(c, account), 'POST', '/v1/refunds', { payment_intent: paymentIntentId, refund_application_fee: true, reason: 'requested_by_customer' }, `cue-product-refund-${purchaseId}`);
  return str(r.status) ?? 'pending';
}

/** Refunds a whole tip and returns Cue's fee with it. */
export async function refundTip(c: ConnectClient, account: string, paymentIntentId: string, tipId: string): Promise<string> {
  const r = await stripeRequest(on(c, account), 'POST', '/v1/refunds', { payment_intent: paymentIntentId, refund_application_fee: true, reason: 'requested_by_customer' }, `cue-tip-refund-${tipId}`);
  return str(r.status) ?? 'pending';
}

export interface SubSnap { id: string; status?: string; customerId?: string; periodEnd?: number; cancelAtPeriodEnd: boolean; membershipId?: string }

/** A subscription as Stripe sent it; the period end moved onto the item in newer API versions, so both are read. */
export function subSnapOf(o: Obj): SubSnap | null {
  const id = str(o.id);
  if (!id || (o.object !== undefined && o.object !== 'subscription')) return null;
  const item = obj((Array.isArray(obj(o.items).data) ? (obj(o.items).data as unknown[]) : [])[0]);
  const cust = o.customer;
  return {
    id, status: str(o.status), customerId: str(cust) ?? str(obj(cust).id),
    periodEnd: num(item.current_period_end) ?? num(o.current_period_end),
    cancelAtPeriodEnd: o.cancel_at_period_end === true || num(o.cancel_at) !== undefined,
    membershipId: str(obj(o.metadata).membershipId),
  };
}

export async function retrieveSubscription(c: ConnectClient, account: string, subscriptionId: string): Promise<SubSnap | null> {
  return subSnapOf(await stripeRequest(on(c, account), 'GET', `/v1/subscriptions/${encodeURIComponent(subscriptionId)}`));
}

/** Cancel at the period end (true) or keep renewing (false); answers the subscription as Stripe now has it. */
export async function setMemberCancel(c: ConnectClient, account: string, subscriptionId: string, cancel: boolean, key: string): Promise<SubSnap | null> {
  return subSnapOf(await stripeRequest(on(c, account), 'POST', `/v1/subscriptions/${encodeURIComponent(subscriptionId)}`, { cancel_at_period_end: cancel }, key));
}

/** Ends a subscription at once (the creator deleted their account). Already ended counts as done. */
export async function endSubscriptionNow(c: ConnectClient, account: string, subscriptionId: string): Promise<void> {
  try {
    await stripeRequest(on(c, account), 'DELETE', `/v1/subscriptions/${encodeURIComponent(subscriptionId)}`);
  } catch (e) {
    if (e instanceof StripeError && (e.status === 404 || e.code === 'resource_missing')) return;
    throw e;
  }
}

/** The customer portal on the creator's account: card, receipts, and cancel at the period end (never at once). */
export function portalConfigParams(creatorName: string): FormParams {
  return {
    business_profile: { headline: `Your membership with ${creatorName}`.slice(0, 60) },
    features: {
      subscription_cancel: { enabled: true, mode: 'at_period_end', proration_behavior: 'none' },
      payment_method_update: { enabled: true },
      invoice_history: { enabled: true },
    },
  };
}

export async function createPortalConfig(c: ConnectClient, account: string, creatorName: string): Promise<string> {
  const r = await stripeRequest(on(c, account), 'POST', '/v1/billing_portal/configurations', portalConfigParams(creatorName), `cue-portal-config-${account}`);
  const id = str(r.id);
  if (!id) throw new StripeError(502, 'Stripe gave no portal configuration');
  return id;
}

export async function createMemberPortal(c: ConnectClient, account: string, customerId: string, configuration: string, returnUrl: string): Promise<string> {
  const r = await stripeRequest(on(c, account), 'POST', '/v1/billing_portal/sessions', { customer: customerId, configuration, return_url: returnUrl }, `cue-portal-${customerId}-${Date.now()}`);
  const url = str(r.url);
  if (!url) throw new StripeError(502, 'Stripe gave no portal address');
  return url;
}

/** A checkout's status and what it made (subscription or payment intent), read back from the creator's account. */
export async function readCheckout(c: ConnectClient, account: string, sessionId: string): Promise<{ status?: string; subscriptionId?: string; paymentIntentId?: string }> {
  const r = await stripeRequest(on(c, account), 'GET', `/v1/checkout/sessions/${encodeURIComponent(sessionId)}`);
  return { status: str(r.status), subscriptionId: str(r.subscription) ?? str(obj(r.subscription).id), paymentIntentId: str(r.payment_intent) ?? str(obj(r.payment_intent).id) };
}

/** Refunds a payment no tip row stands behind (Cue's fee returned too). */
export async function refundStrayPayment(c: ConnectClient, account: string, paymentIntentId: string): Promise<void> {
  try {
    await stripeRequest(on(c, account), 'POST', '/v1/refunds', { payment_intent: paymentIntentId, refund_application_fee: true, reason: 'requested_by_customer' }, `cue-stray-refund-${paymentIntentId}`);
  } catch (e) {
    if (e instanceof StripeError && e.code === 'charge_already_refunded') return;
    throw e;
  }
}

/**
 * Closes a checkout nobody may pay any more (the creator is leaving). If it
 * already completed, whatever it made is undone: a subscription ends at once,
 * a tip is refunded. Nobody is ever charged for a row Cue no longer has.
 */
export async function closeCheckout(c: ConnectClient, account: string, sessionId: string): Promise<'expired' | 'undone' | 'gone'> {
  try {
    await stripeRequest(on(c, account), 'POST', `/v1/checkout/sessions/${encodeURIComponent(sessionId)}/expire`, {}, `cue-expire-${sessionId}`);
    return 'expired';
  } catch (e) {
    if (!(e instanceof StripeError) || e.status >= 500) throw e;
  }
  const cs = await readCheckout(c, account, sessionId);
  if (cs.subscriptionId) { await endSubscriptionNow(c, account, cs.subscriptionId); return 'undone'; }
  if (cs.paymentIntentId) { await refundStrayPayment(c, account, cs.paymentIntentId); return 'undone'; }
  return 'gone';
}
