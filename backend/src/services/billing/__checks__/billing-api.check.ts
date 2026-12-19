/**
 * Stripe REST requests (services/billing/stripeApi.ts) with a stubbed fetch:
 * form encoding, the Checkout Session body (subscription mode, automatic tax,
 * promotion codes, trial), the Customer Portal body, a plan change with
 * proration, cancel on deletion, headers and error mapping. Nothing leaves
 * the process.
 *
 *   run: npx tsx src/services/billing/__checks__/billing-api.check.ts
 */
import {
  STRIPE_API, StripeError, cancelSubscriptionNow, changeSubscriptionPrice, checkoutParams, createCheckoutSession, createPortalSession,
  formEncode, previewNextInvoice, setCancelAtPeriodEnd, type FetchLike, type StripeClient,
} from '../stripeApi';

let failed = 0;
let passed = 0;
function check(ok: boolean, name: string, detail?: unknown): void {
  if (ok) { passed++; return; }
  failed++;
  process.stdout.write(`FAIL ${name}${detail === undefined ? '' : ` ${JSON.stringify(detail)}`}\n`);
}

interface Call { url: string; method: string; headers: Record<string, string>; body?: string }

function stub(reply: { status: number; body: unknown }): { client: StripeClient; calls: Call[] } {
  const calls: Call[] = [];
  const fetch: FetchLike = async (url, init) => {
    calls.push({ url, method: init.method, headers: init.headers, body: init.body });
    return { ok: reply.status < 300, status: reply.status, json: async () => reply.body };
  };
  return { client: { secretKey: 'sk_test_123', fetch }, calls };
}

const form = (body: string | undefined) => new URLSearchParams(body ?? '');

async function main(): Promise<void> {
  // Encoding: nested objects and arrays become bracketed keys; undefined is left out.
  check(formEncode({ a: 1, b: { c: 'x y', d: undefined }, e: [{ f: true }] }) === 'a=1&b%5Bc%5D=x%20y&e%5B0%5D%5Bf%5D=true', 'bracketed form encoding', formEncode({ a: 1, b: { c: 'x y' }, e: [{ f: true }] }));

  const base = { userId: 'u1', email: 'ana@mail.com', priceId: 'price_pm', plan: 'pro' as const, interval: 'month' as const, successUrl: 'https://app/s?ok', cancelUrl: 'https://app/s?no' };

  // Checkout: first subscription, new customer, with a trial.
  const a = stub({ status: 200, body: { id: 'cs_1', url: 'https://checkout.stripe.com/c/cs_1' } });
  const url = await createCheckoutSession(a.client, { ...base, trialDays: 14 }, 'idem-1');
  const call = a.calls[0];
  const p = form(call.body);
  check(url === 'https://checkout.stripe.com/c/cs_1', 'returns the checkout address');
  check(call.url === `${STRIPE_API}/v1/checkout/sessions` && call.method === 'POST', 'posts to /v1/checkout/sessions');
  check(call.headers.Authorization === 'Bearer sk_test_123' && call.headers['Content-Type'] === 'application/x-www-form-urlencoded' && call.headers['Idempotency-Key'] === 'idem-1', 'auth, form type and idempotency key');
  check(p.get('mode') === 'subscription' && p.get('line_items[0][price]') === 'price_pm' && p.get('line_items[0][quantity]') === '1', 'subscription mode, one price');
  check(p.get('automatic_tax[enabled]') === 'true' && p.get('allow_promotion_codes') === 'true' && p.get('billing_address_collection') === 'required', 'Stripe Tax automatic, promotion codes allowed');
  check(p.get('client_reference_id') === 'u1' && p.get('subscription_data[metadata][userId]') === 'u1' && p.get('metadata[plan]') === 'pro', 'the account travels with the session and the subscription');
  check(p.get('customer_email') === 'ana@mail.com' && !p.has('customer'), 'a new customer by email');
  check(p.get('subscription_data[trial_period_days]') === '14', 'trial when configured');
  check(p.get('success_url') === 'https://app/s?ok' && p.get('cancel_url') === 'https://app/s?no', 'return addresses');

  // Checkout for a returning customer, no trial left.
  const again = form(formEncode(checkoutParams({ ...base, customerId: 'cus_1', trialDays: 0 })));
  check(again.get('customer') === 'cus_1' && !again.has('customer_email') && again.get('customer_update[address]') === 'auto', 'existing customer, address updated for tax');
  check(!again.has('subscription_data[trial_period_days]'), 'no trial when not configured or already used');

  // Portal.
  const b = stub({ status: 200, body: { url: 'https://billing.stripe.com/p/session/x' } });
  const portal = await createPortalSession(b.client, 'cus_1', 'https://app/settings?s=plan', 'bpc_1', 'idem-2');
  const pp = form(b.calls[0].body);
  check(portal.startsWith('https://billing.stripe.com/') && b.calls[0].url === `${STRIPE_API}/v1/billing_portal/sessions`, 'portal address from /v1/billing_portal/sessions');
  check(pp.get('customer') === 'cus_1' && pp.get('return_url') === 'https://app/settings?s=plan' && pp.get('configuration') === 'bpc_1', 'portal body');
  const b2 = stub({ status: 200, body: { url: 'https://billing.stripe.com/p/y' } });
  await createPortalSession(b2.client, 'cus_1', 'https://r', undefined, 'idem-3');
  check(!form(b2.calls[0].body).has('configuration'), 'default portal when none configured');

  // Plan change with proration.
  const c = stub({ status: 200, body: { id: 'sub_1' } });
  await changeSubscriptionPrice(c.client, 'sub_1', 'si_1', 'price_bm', true, 'idem-4');
  const cp = form(c.calls[0].body);
  check(c.calls[0].url === `${STRIPE_API}/v1/subscriptions/sub_1` && cp.get('items[0][id]') === 'si_1' && cp.get('items[0][price]') === 'price_bm', 'change swaps the item price');
  check(cp.get('proration_behavior') === 'always_invoice' && cp.get('payment_behavior') === 'error_if_incomplete' && cp.get('cancel_at_period_end') === 'false', 'upgrade: prorated now, only if paid, undoes a pending cancel');
  const d = stub({ status: 200, body: {} });
  await changeSubscriptionPrice(d.client, 'sub_1', 'si_1', 'price_cm', false, 'idem-5');
  check(form(d.calls[0].body).get('proration_behavior') === 'create_prorations', 'downgrade: credit on the next invoice');

  // Cancel on deletion: DELETE, no body; an already-gone subscription is fine.
  const e = stub({ status: 200, body: { id: 'sub_1', status: 'canceled' } });
  await cancelSubscriptionNow(e.client, 'sub_1');
  check(e.calls[0].method === 'DELETE' && e.calls[0].url === `${STRIPE_API}/v1/subscriptions/sub_1` && e.calls[0].body === undefined && !e.calls[0].headers['Idempotency-Key'], 'cancel is a DELETE');
  const gone = stub({ status: 404, body: { error: { code: 'resource_missing', message: 'No such subscription' } } });
  let goneOk = true;
  try { await cancelSubscriptionNow(gone.client, 'sub_x'); } catch { goneOk = false; }
  check(goneOk, 'an already-ended subscription counts as cancelled');

  // Errors keep Stripe's status, code and message.
  const bad = stub({ status: 402, body: { error: { code: 'card_declined', message: 'Your card was declined.' } } });
  let err: unknown = null;
  try { await changeSubscriptionPrice(bad.client, 'sub_1', 'si_1', 'price_bm', true, 'idem-6'); } catch (x) { err = x; }
  check(err instanceof StripeError && err.status === 402 && err.code === 'card_declined', 'declined card surfaces as a StripeError', err);
  const noUrl = stub({ status: 200, body: {} });
  let threw = false;
  try { await createCheckoutSession(noUrl.client, { ...base, trialDays: 0 }, 'idem-7'); } catch { threw = true; }
  check(threw, 'a reply without an address is an error');

  // Cancel at period end and undo it: one POST to the subscription, the "why" as Stripe's feedback.
  const cancel = stub({ status: 200, body: { id: 'sub_1', status: 'active', cancel_at_period_end: true } });
  await setCancelAtPeriodEnd(cancel.client, 'sub_1', true, 'too_expensive', 'idem-8');
  const cb = new URLSearchParams(cancel.calls[0].body ?? '');
  check(cancel.calls[0].url === `${STRIPE_API}/v1/subscriptions/sub_1` && cb.get('cancel_at_period_end') === 'true' && cb.get('cancellation_details[feedback]') === 'too_expensive' && cancel.calls[0].headers['Idempotency-Key'] === 'idem-8', 'cancel at period end with feedback', cancel.calls[0]);
  await setCancelAtPeriodEnd(cancel.client, 'sub_1', false, 'too_expensive', 'idem-9');
  const rb = new URLSearchParams(cancel.calls[1].body ?? '');
  check(rb.get('cancel_at_period_end') === 'false' && !rb.has('cancellation_details[feedback]'), 'reactivate sends no feedback');
  const prev = stub({ status: 200, body: { object: 'invoice', amount_due: 59000, currency: 'usd' } });
  const amount = await previewNextInvoice(prev.client, 'cus_1', 'sub_1');
  check(amount?.cents === 59000 && amount.currency === 'usd' && prev.calls[0].url.endsWith('/v1/invoices/create_preview'), 'next invoice preview', amount);


  process.stdout.write(`billing-api: ${passed} passed, ${failed} failed\n`);
  process.exit(failed ? 1 : 0);
}

void main();
