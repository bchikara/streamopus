import { randomBytes } from 'crypto';
import { PLANS } from '../../../config/plans';
import { STUB_SOURCE, planOfPrice } from '../../../config/billing';
import { logger } from '../../../utils/logger';
import { parseEvent } from '../../../utils/billing/stripeObjects';
import { appBase, apiBase } from '../../email/links';
import type { FetchLike } from '../stripeApi';

/**
 * TEST ONLY (BILLING_STUB, never in production): an in-process Stripe for
 * browser tests and local runs without Stripe keys. It answers the calls
 * services/billing/stripeApi.ts makes (checkout and portal sessions, plan
 * change, cancel at period end, cancel now, invoice preview), keeps
 * subscriptions in memory, and delivers the events a real Stripe would send
 * through the same webhook code (services/billing/webhook.ts), a moment later.
 * Checkout "completes" when the browser opens its address
 * (routes/billingStubRoutes.ts).
 */

type Obj = Record<string, unknown>;

interface Checkout { id: string; userId: string; priceId: string; customer?: string; email?: string; successUrl: string }

const checkouts = new Map<string, Checkout>();
const subs = new Map<string, Obj>();

const id = (prefix: string) => `${prefix}_stub_${randomBytes(9).toString('hex')}`;
const nowSec = () => Math.floor(Date.now() / 1000);

function priceObj(priceId: string): Obj {
  const p = planOfPrice(STUB_SOURCE, priceId);
  const monthly = p ? PLANS[p.plan].price * 100 : 0;
  return { id: priceId, object: 'price', currency: 'usd', unit_amount: p?.interval === 'year' ? monthly * 10 : monthly, recurring: { interval: p?.interval ?? 'month' } };
}

const periodEnd = (priceId: string) => nowSec() + (planOfPrice(STUB_SOURCE, priceId)?.interval === 'year' ? 365 : 30) * 86_400;

function form(body: string | undefined): URLSearchParams { return new URLSearchParams(body ?? ''); }

/** Delivers one event through the real webhook path, as Stripe would a moment after the call. */
export function emit(type: string, object: Obj): void {
  setTimeout(() => {
    void (async () => {
      const event = parseEvent({ id: id('evt'), object: 'event', type, created: nowSec(), data: { object } });
      if (!event) return;
      const [{ processEvent }, { webhookDeps }] = await Promise.all([import('../webhook'), import('../webhookStore')]);
      const outcome = await processEvent(event, await webhookDeps());
      logger.info('Stub Stripe event', { type, outcome });
    })().catch((e: unknown) => logger.warn('Stub Stripe event failed', { type, error: String(e) }));
  }, 300);
}

function newSubscription(c: Checkout, customer: string): Obj {
  const sub: Obj = {
    id: id('sub'), object: 'subscription', customer, status: 'active', cancel_at_period_end: false, current_period_end: periodEnd(c.priceId),
    trial_end: null, metadata: { userId: c.userId },
    items: { data: [{ id: id('si'), price: priceObj(c.priceId), quantity: 1, current_period_end: periodEnd(c.priceId) }] },
  };
  subs.set(String(sub.id), sub);
  return sub;
}

/** The browser opened a checkout address: the subscription starts and its events go out. Returns where to send the browser. */
export function completeCheckout(checkoutId: string): string | null {
  const c = checkouts.get(checkoutId);
  if (!c) return null;
  checkouts.delete(checkoutId);
  const customer = c.customer ?? id('cus');
  const sub = newSubscription(c, customer);
  emit('checkout.session.completed', { id: c.id, object: 'checkout.session', mode: 'subscription', customer, subscription: sub.id, client_reference_id: c.userId });
  emit('customer.subscription.created', sub);
  return c.successUrl;
}

/** Moves a subscription's renewal to `days` from now (tests of the renewal reminder). */
export function renewIn(subscriptionId: string, days: number): boolean {
  const sub = subs.get(subscriptionId);
  if (!sub) return false;
  sub.current_period_end = nowSec() + Math.round(days * 86_400);
  emit('customer.subscription.updated', sub);
  return true;
}

function updateSubscription(sub: Obj, f: URLSearchParams): Obj {
  if (f.has('cancel_at_period_end')) sub.cancel_at_period_end = f.get('cancel_at_period_end') === 'true';
  const price = f.get('items[0][price]');
  if (price) {
    const items = (sub.items as { data: Obj[] }).data;
    items[0] = { ...items[0], price: priceObj(price) };
  }
  emit('customer.subscription.updated', { ...sub });
  return sub;
}

type Answer = { status: number; body: unknown };

function route(method: string, path: string, f: URLSearchParams): Answer {
  if (method === 'POST' && path === '/v1/checkout/sessions') {
    const c: Checkout = { id: id('cs'), userId: f.get('client_reference_id') ?? '', priceId: f.get('line_items[0][price]') ?? '', customer: f.get('customer') ?? undefined, email: f.get('customer_email') ?? undefined, successUrl: f.get('success_url') ?? appBase() };
    checkouts.set(c.id, c);
    return { status: 200, body: { id: c.id, object: 'checkout.session', url: `${apiBase()}/api/billing/stub/checkout/${c.id}` } };
  }
  if (method === 'POST' && path === '/v1/billing_portal/sessions') return { status: 200, body: { url: f.get('return_url') ?? appBase() } };
  if (method === 'POST' && path === '/v1/invoices/create_preview') {
    const sub = subs.get(f.get('subscription') ?? '');
    const item = sub ? (sub.items as { data: Array<{ price: Obj }> }).data[0] : null;
    return item ? { status: 200, body: { object: 'invoice', amount_due: item.price.unit_amount, currency: 'usd' } } : { status: 404, body: { error: { message: 'No such subscription', code: 'resource_missing' } } };
  }
  const m = /^\/v1\/subscriptions\/([^/]+)$/.exec(path);
  const sub = m ? subs.get(decodeURIComponent(m[1])) : undefined;
  if (m && !sub) return { status: 404, body: { error: { message: 'No such subscription', code: 'resource_missing' } } };
  if (sub && method === 'POST') return { status: 200, body: updateSubscription(sub, f) };
  if (sub && method === 'DELETE') {
    sub.status = 'canceled';
    emit('customer.subscription.deleted', { ...sub });
    return { status: 200, body: sub };
  }
  return { status: 404, body: { error: { message: `Stub Stripe does not answer ${method} ${path}` } } };
}

export const fakeStripeFetch: FetchLike = async (url, init) => {
  const u = new URL(url);
  const a = route(init.method, u.pathname, init.method === 'POST' ? form(init.body) : u.searchParams);
  return { ok: a.status < 400, status: a.status, json: async () => a.body };
};
