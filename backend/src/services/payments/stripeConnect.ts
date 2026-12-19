import { assertWritable } from '../../startup/readOnlyGuard';
import { STRIPE_API, StripeError, stripeRequest, type FetchLike, type FormParams, type StripeClient } from '../billing/stripeApi';
import type { CardPaymentsStatus } from '../../models/PayoutAccount';

/**
 * The Stripe calls for creator payouts and ticket sales, over fetch (no SDK,
 * like services/billing/stripeApi.ts). Connected accounts use Accounts v2
 * (`/v2/core/accounts`, JSON bodies, an explicit Stripe-Version) configured
 * as Stripe advises for SaaS platforms whose users run their own business:
 * full Stripe Dashboard, Stripe collects its fees from the creator and carries
 * negative balances, merchant configuration with card payments. Tickets are
 * direct charges: a Checkout Session created ON the creator's account with
 * Cue's `application_fee_amount`. Body builders are pure and checked with a
 * fake fetch (`__checks__/payments.check.ts`).
 */

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const obj = (v: unknown): Obj => (isObj(v) ? v : {});
const str = (v: unknown): string | undefined => (typeof v === 'string' && v ? v : undefined);

export interface ConnectClient { secretKey: string; fetch: FetchLike; apiVersion: string; timeoutMs?: number }

/** A v2 call: JSON in and out, the Stripe-Version header, Idempotency-Key on writes. */
export async function stripeV2(client: ConnectClient, method: 'GET' | 'POST', path: string, body?: Obj, idempotencyKey?: string): Promise<Obj> {
  assertWritable('Stripe call');
  const headers: Record<string, string> = { Authorization: `Bearer ${client.secretKey}`, 'Stripe-Version': client.apiVersion };
  if (method === 'POST') headers['Content-Type'] = 'application/json';
  if (method === 'POST' && idempotencyKey) headers['Idempotency-Key'] = idempotencyKey;
  const res = await client.fetch(`${STRIPE_API}${path}`, {
    method, headers, ...(method === 'POST' ? { body: JSON.stringify(body ?? {}) } : {}), signal: AbortSignal.timeout(client.timeoutMs ?? 20_000),
  });
  const data = obj(await res.json().catch(() => null));
  if (!res.ok) {
    const err = obj(data.error);
    throw new StripeError(res.status, str(err.message) ?? 'Stripe request failed', str(err.code));
  }
  return data;
}

const v1 = (c: ConnectClient, account?: string): StripeClient => ({ secretKey: c.secretKey, fetch: c.fetch, timeoutMs: c.timeoutMs, ...(account ? { account } : {}) });

export interface NewAccountInput { email: string; name: string; country?: string }

export function accountBody(i: NewAccountInput): Obj {
  return {
    contact_email: i.email,
    display_name: i.name.slice(0, 100),
    dashboard: 'full',
    ...(i.country ? { identity: { country: i.country.toLowerCase() } } : {}),
    configuration: { merchant: { capabilities: { card_payments: { requested: true } } } },
    defaults: { responsibilities: { fees_collector: 'stripe', losses_collector: 'stripe' } },
    include: ['configuration.merchant', 'requirements'],
  };
}

export async function createConnectedAccount(c: ConnectClient, i: NewAccountInput, idempotencyKey: string): Promise<string> {
  const r = await stripeV2(c, 'POST', '/v2/core/accounts', accountBody(i), idempotencyKey);
  const id = str(r.id);
  if (!id) throw new StripeError(502, 'Stripe gave no account id');
  return id;
}

/**
 * Before 2026-11-18 `account_onboarding.configurations` is required; from
 * 2026-11-18.endive the reference no longer lists it, so it is sent only to
 * older pinned versions (OWNER-CONFIRM against the pinned version).
 */
export const needsConfigurations = (apiVersion: string): boolean => apiVersion.slice(0, 10) < '2026-11-18';

export function onboardingLinkBody(accountId: string, returnUrl: string, refreshUrl: string, apiVersion: string): Obj {
  const onboarding: Obj = { return_url: returnUrl, refresh_url: refreshUrl, collection_options: { fields: 'currently_due' } };
  if (needsConfigurations(apiVersion)) onboarding.configurations = ['merchant'];
  return { account: accountId, use_case: { type: 'account_onboarding', account_onboarding: onboarding } };
}

/** A one-time link to Stripe's hosted onboarding (identity, bank, tax). It expires within minutes; make one per click. */
export async function createOnboardingLink(c: ConnectClient, accountId: string, returnUrl: string, refreshUrl: string): Promise<string> {
  const r = await stripeV2(c, 'POST', '/v2/core/account_links', onboardingLinkBody(accountId, returnUrl, refreshUrl, c.apiVersion));
  const url = str(r.url);
  if (!url) throw new StripeError(502, 'Stripe gave no onboarding address');
  return url;
}

export interface AccountStatus { cardPayments: CardPaymentsStatus; requirementsDue: boolean }

const CARD_STATES: readonly CardPaymentsStatus[] = ['active', 'pending', 'restricted', 'rejected', 'unsupported'];

/** Reads configuration.merchant.capabilities.card_payments.status and whether requirements are outstanding. */
export function accountStatusOf(account: Obj): AccountStatus {
  const status = str(obj(obj(obj(obj(account.configuration).merchant).capabilities).card_payments).status);
  const entries = obj(account.requirements).entries;
  return {
    cardPayments: CARD_STATES.includes(status as CardPaymentsStatus) ? (status as CardPaymentsStatus) : 'unknown',
    requirementsDue: Array.isArray(entries) ? entries.length > 0 : status !== 'active',
  };
}

export async function retrieveAccountStatus(c: ConnectClient, accountId: string): Promise<AccountStatus> {
  const q = 'include[0]=configuration.merchant&include[1]=requirements';
  return accountStatusOf(await stripeV2(c, 'GET', `/v2/core/accounts/${encodeURIComponent(accountId)}?${q}`));
}

export interface TicketCheckoutInput {
  registrantId: string;
  webinarId: string;
  title: string;
  mode: 'live' | 'replay';
  email: string;
  price: number;
  currency: string;
  fee: number;
  expiresAt: number;
  successUrl: string;
  cancelUrl: string;
}

/**
 * Checkout in payment mode on the creator's account. No payment_method_types
 * (Stripe picks the methods the creator turned on); tax is the creator's
 * (they are the seller; OPEN_QUESTIONS 15). The registrant id rides in the
 * metadata so the webhook finds the row; only ids are stored.
 */
export function ticketCheckoutParams(i: TicketCheckoutInput): FormParams {
  const meta = { registrantId: i.registrantId, webinarId: i.webinarId, kind: 'cue-ticket', mode: i.mode };
  return {
    mode: 'payment',
    line_items: [{ quantity: 1, price_data: { currency: i.currency, unit_amount: i.price, product_data: { name: `${i.mode === 'replay' ? 'Replay: ' : ''}${i.title}`.slice(0, 250) } } }],
    customer_email: i.email,
    client_reference_id: i.registrantId,
    metadata: meta,
    // Stripe wants a positive fee below the charge; a 0% fee simply sends none.
    payment_intent_data: { ...(i.fee > 0 && i.fee < i.price ? { application_fee_amount: i.fee } : {}), metadata: meta },
    expires_at: Math.floor(i.expiresAt / 1000),
    success_url: i.successUrl,
    cancel_url: i.cancelUrl,
  };
}

export async function createTicketCheckout(c: ConnectClient, accountId: string, i: TicketCheckoutInput, idempotencyKey: string): Promise<{ id: string; url: string }> {
  const r = await stripeRequest(v1(c, accountId), 'POST', '/v1/checkout/sessions', ticketCheckoutParams(i), idempotencyKey);
  const id = str(r.id);
  const url = str(r.url);
  if (!id || !url) throw new StripeError(502, 'Stripe gave no checkout address');
  return { id, url };
}

export interface CheckoutSnap { id: string; status?: string; paymentStatus?: string; paymentIntentId?: string; registrantId?: string }

export function checkoutSnapOf(o: Obj): CheckoutSnap | null {
  const id = str(o.id);
  if (!id) return null;
  const pi = o.payment_intent;
  return { id, status: str(o.status), paymentStatus: str(o.payment_status), paymentIntentId: str(pi) ?? str(obj(pi).id), registrantId: str(obj(o.metadata).registrantId) ?? str(o.client_reference_id) };
}

/** Reads a checkout back (the landing page asks when the webhook has not arrived yet). */
export async function retrieveCheckout(c: ConnectClient, accountId: string, sessionId: string): Promise<CheckoutSnap | null> {
  return checkoutSnapOf(await stripeRequest(v1(c, accountId), 'GET', `/v1/checkout/sessions/${encodeURIComponent(sessionId)}`));
}

/**
 * Closes an open checkout so it can no longer be paid (before a new one
 * replaces it). Stripe refuses for a session that is not open; the caller
 * then reads it back to see whether it completed.
 */
export async function expireCheckout(c: ConnectClient, accountId: string, sessionId: string): Promise<void> {
  await stripeRequest(v1(c, accountId), 'POST', `/v1/checkout/sessions/${encodeURIComponent(sessionId)}/expire`, {}, `cue-expire-${sessionId}`);
}

/** Refunds the whole ticket on the creator's account and returns Cue's fee with it (owner decision; OPEN_QUESTIONS 15). */
export async function refundTicket(c: ConnectClient, accountId: string, paymentIntentId: string, idempotencyKey: string): Promise<string> {
  const r = await stripeRequest(v1(c, accountId), 'POST', '/v1/refunds', { payment_intent: paymentIntentId, refund_application_fee: true, reason: 'requested_by_customer' }, idempotencyKey);
  return str(r.status) ?? 'pending';
}
