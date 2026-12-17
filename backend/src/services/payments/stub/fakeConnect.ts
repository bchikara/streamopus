import { randomBytes } from 'crypto';
import { logger } from '../../../utils/logger';
import { parseConnectEvent } from '../../../utils/payments/connectEvents';
import { appBase, apiBase } from '../../email/links';
import type { FetchLike } from '../../billing/stripeApi';

/**
 * TEST ONLY (PAYMENTS_STUB, never in production; config/envGroups/ai.ts): an
 * in-process Stripe Connect for browser tests and local runs without keys,
 * like services/billing/stub/fakeStripe.ts. It answers the calls Cue makes
 * for payouts, tickets, tips and memberships (Accounts v2 create/read/link,
 * Checkout Sessions in payment and subscription mode on a connected account,
 * expire, refunds, subscriptions, customer portal) and delivers the events a
 * real Stripe would send through the same Connect event code
 * (services/payments/connectWebhook.ts processConnectEvent), a moment later.
 * Checkout "completes" when the browser opens its address
 * (routes/paymentsStubRoutes.ts).
 */

type Obj = Record<string, unknown>;

interface Checkout { id: string; account: string; form: URLSearchParams; status: 'open' | 'complete' | 'expired'; paymentIntent?: string; subscription?: string; customer?: string }

const checkouts = new Map<string, Checkout>();
const subs = new Map<string, Obj & { account: string; email: string }>();

const hex = (n = 12) => randomBytes(n).toString('hex');
const nowSec = () => Math.floor(Date.now() / 1000);
const MONTH = 30 * 86_400;

/** The bracketed form keys under a prefix, e.g. metadata[kind] -> {kind}. */
function bag(f: URLSearchParams, prefix: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of f.entries()) if (k.startsWith(`${prefix}[`) && k.endsWith(']') && !k.slice(prefix.length + 1, -1).includes('[')) out[k.slice(prefix.length + 1, -1)] = v;
  return out;
}

/** Delivers one Connect event through the real event code, as Stripe would a moment after the call. */
export function emitConnect(type: string, object: Obj, account: string): void {
  setTimeout(() => {
    void (async () => {
      const event = parseConnectEvent({ id: `evt_stub_${hex()}`, object: 'event', type, created: nowSec(), account, data: { object } });
      if (!event) return;
      const { processConnectEvent } = await import('../connectWebhook');
      logger.info('Stub Connect event', { type, outcome: await processConnectEvent(event) });
    })().catch((e: unknown) => logger.warn('Stub Connect event failed', { type, error: String(e) }));
  }, 300);
}

function sessionObj(c: Checkout): Obj {
  return {
    id: c.id, object: 'checkout.session', mode: c.form.get('mode'), status: c.status,
    payment_status: c.status === 'complete' ? 'paid' : 'unpaid', payment_intent: c.paymentIntent ?? null,
    subscription: c.subscription ?? null, customer: c.customer ?? null,
    client_reference_id: c.form.get('client_reference_id'), metadata: bag(c.form, 'metadata'),
  };
}

function newSubscription(c: Checkout): Obj & { account: string; email: string } {
  const end = nowSec() + MONTH;
  const sub = {
    id: `sub_stub_${hex()}`, object: 'subscription', status: 'active', customer: c.customer, cancel_at_period_end: false, cancel_at: null,
    current_period_end: end, metadata: subMeta(c.form),
    items: { data: [{ id: `si_stub_${hex()}`, current_period_end: end, price: { unit_amount: Number(c.form.get('line_items[0][price_data][unit_amount]')), currency: c.form.get('line_items[0][price_data][currency]'), recurring: { interval: 'month' } } }] },
    account: c.account, email: c.form.get('customer_email') ?? '',
  };
  subs.set(sub.id, sub);
  return sub;
}

function subMeta(f: URLSearchParams): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of f.entries()) {
    const m = /^subscription_data\[metadata\]\[([^\]]+)\]$/.exec(k);
    if (m) out[m[1]] = v;
  }
  return out;
}

/** A paid invoice of a subscription: its monthly price, as Stripe reports amount_paid (revenue reports read it). */
function invoiceOf(s: Obj): Obj {
  const price = obj0((s.items as { data: Obj[] }).data[0]?.price);
  return { id: `in_stub_${hex()}`, object: 'invoice', subscription: s.id, amount_paid: Number(price.unit_amount ?? 0), currency: String(price.currency ?? 'usd'), status_transitions: { paid_at: nowSec() } };
}
const obj0 = (v: unknown): Obj => (v && typeof v === 'object' ? (v as Obj) : {});

const pub = (s: Obj & { account: string; email: string }): Obj => {
  const { account: _a, email: _e, ...rest } = s;
  return { ...rest };
};

/** The browser opened a checkout address: it is paid and its events go out. Returns where to send the browser. */
export function completeConnectCheckout(id: string): string | null {
  const c = checkouts.get(id);
  if (!c || c.status !== 'open') return null;
  c.status = 'complete';
  c.customer = `cus_stub_${hex()}`;
  if (c.form.get('mode') === 'subscription') {
    const sub = newSubscription(c);
    c.subscription = String(sub.id);
    emitConnect('checkout.session.completed', sessionObj(c), c.account);
    emitConnect('customer.subscription.created', pub(sub), c.account);
    emitConnect('invoice.paid', invoiceOf(sub), c.account);
  } else {
    c.paymentIntent = `pi_stub_${hex()}`;
    emitConnect('checkout.session.completed', sessionObj(c), c.account);
  }
  const back = c.form.get('success_url') ?? appBase();
  return back.startsWith(appBase()) ? back : appBase();
}

/** What the fake holds, for checks: a member's latest subscription status, and the payment intents refunded. */
export const stubSubscriptionStatus = (email: string): string | null => String([...subs.values()].reverse().find((x) => x.email === email.toLowerCase())?.status ?? '') || null;
export const stubRefunds: string[] = [];
export const stubCheckoutStatus = (id: string): string | null => checkouts.get(id)?.status ?? null;

/** The period of a member's subscription ends now: a cancelled one is deleted, a running one renews. */
export function endPeriod(email: string): boolean {
  const s = [...subs.values()].reverse().find((x) => x.email === email.toLowerCase() && x.status !== 'canceled');
  if (!s) return false;
  if (s.cancel_at_period_end) {
    s.status = 'canceled';
    emitConnect('customer.subscription.deleted', pub(s), s.account);
  } else {
    s.current_period_end = Number(s.current_period_end) + MONTH;
    emitConnect('invoice.paid', invoiceOf(s), s.account);
  }
  return true;
}

/** Moves a member's renewal to `days` from now (renewal reminder tests). */
export function renewMemberIn(email: string, days: number): boolean {
  const s = [...subs.values()].reverse().find((x) => x.email === email.toLowerCase() && x.status === 'active');
  if (!s) return false;
  s.current_period_end = nowSec() + Math.round(days * 86_400);
  (s.items as { data: Obj[] }).data[0].current_period_end = s.current_period_end;
  emitConnect('customer.subscription.updated', pub(s), s.account);
  return true;
}

type Answer = { status: number; body: unknown };
const ok = (body: unknown): Answer => ({ status: 200, body });
const missing = (what: string): Answer => ({ status: 404, body: { error: { message: `No such ${what}`, code: 'resource_missing' } } });

function v2(method: string, path: string, body: Obj): Answer | null {
  if (method === 'POST' && path === '/v2/core/accounts') {
    return ok({ id: `acct_stub_${hex(8)}`, object: 'v2.core.account' });
  }
  if (method === 'POST' && path === '/v2/core/account_links') {
    const ret = String((((body.use_case as Obj)?.account_onboarding as Obj)?.return_url) ?? appBase());
    return ok({ url: `${apiBase()}/api/payments/stub/onboard?back=${encodeURIComponent(ret)}` });
  }
  if (method === 'GET' && path.startsWith('/v2/core/accounts/')) {
    return ok({ configuration: { merchant: { capabilities: { card_payments: { status: 'active' } } } }, requirements: { entries: [] } });
  }
  return null;
}

function checkoutRoute(method: string, path: string, f: URLSearchParams, account: string): Answer | null {
  if (method === 'POST' && path === '/v1/checkout/sessions') {
    const c: Checkout = { id: `cs_test_stub${hex()}`, account, form: f, status: 'open' };
    checkouts.set(c.id, c);
    return ok({ ...sessionObj(c), url: `${apiBase()}/api/payments/stub/checkout/${c.id}` });
  }
  const m = /^\/v1\/checkout\/sessions\/([^/]+)(\/expire)?$/.exec(path);
  if (!m) return null;
  const c = checkouts.get(decodeURIComponent(m[1]));
  if (!c || c.account !== account) return missing('checkout session');
  if (method === 'POST' && m[2]) {
    if (c.status !== 'open') return { status: 400, body: { error: { message: 'Only open sessions can be expired.' } } };
    c.status = 'expired';
    emitConnect('checkout.session.expired', sessionObj(c), account);
  }
  return ok(sessionObj(c));
}

function subscriptionRoute(method: string, path: string, f: URLSearchParams, account: string): Answer | null {
  const m = /^\/v1\/subscriptions\/([^/]+)$/.exec(path);
  if (!m) return null;
  const s = subs.get(decodeURIComponent(m[1]));
  if (!s || s.account !== account) return missing('subscription');
  if (method === 'POST' && f.has('cancel_at_period_end')) {
    s.cancel_at_period_end = f.get('cancel_at_period_end') === 'true';
    emitConnect('customer.subscription.updated', pub(s), account);
  }
  if (method === 'DELETE') {
    s.status = 'canceled';
    emitConnect('customer.subscription.deleted', pub(s), account);
  }
  return ok(pub(s));
}

function route(method: string, path: string, f: URLSearchParams, json: Obj, account: string | undefined): Answer {
  const two = v2(method, path, json);
  if (two) return two;
  if (!account) return { status: 400, body: { error: { message: 'The stub answers connected-account calls only' } } };
  const answer = checkoutRoute(method, path, f, account) ?? subscriptionRoute(method, path, f, account);
  if (answer) return answer;
  if (method === 'POST' && path === '/v1/refunds') {
    const pi = f.get('payment_intent') ?? '';
    const c = [...checkouts.values()].find((x) => x.paymentIntent === pi && x.account === account);
    if (!c) return missing('payment intent');
    const amount = Number(c.form.get('line_items[0][price_data][unit_amount]'));
    stubRefunds.push(pi);
    emitConnect('charge.refunded', { id: `ch_stub_${hex()}`, object: 'charge', payment_intent: pi, amount, amount_refunded: amount, refunded: true }, account);
    return ok({ id: `re_stub_${hex()}`, object: 'refund', status: 'succeeded' });
  }
  if (method === 'POST' && path === '/v1/billing_portal/configurations') return ok({ id: `bpc_stub_${hex(6)}`, object: 'billing_portal.configuration' });
  if (method === 'POST' && path === '/v1/billing_portal/sessions') return ok({ id: `bps_stub_${hex(6)}`, url: f.get('return_url') ?? appBase() });
  return { status: 404, body: { error: { message: `Stub Connect does not answer ${method} ${path}` } } };
}

export const fakeConnectFetch: FetchLike = async (url, init) => {
  const u = new URL(url);
  const isJson = init.headers['Content-Type'] === 'application/json';
  const form = init.method === 'POST' && !isJson ? new URLSearchParams(init.body ?? '') : u.searchParams;
  let json: Obj = {};
  if (isJson && init.body) { try { json = JSON.parse(init.body) as Obj; } catch { json = {}; } }
  const a = route(init.method, u.pathname, form, json, init.headers['Stripe-Account']);
  return { ok: a.status < 400, status: a.status, json: async () => a.body };
};
