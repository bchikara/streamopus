/**
 * The Stripe calls for creator payouts and tickets, against a fake fetch
 * (services/payments/stripeConnect.ts): v2 JSON bodies with Stripe-Version,
 * the account configuration Stripe advises for direct charges, the onboarding
 * link per pinned version, the capability path, and ticket Checkout on the
 * creator's account with Cue's fee and no payment_method_types. Nothing
 * reaches api.stripe.com.
 *
 *   run: npx tsx src/services/payments/__checks__/payments-api.check.ts
 */
import type { FetchLike } from '../../billing/stripeApi';
import {
  accountBody, accountStatusOf, createConnectedAccount, createOnboardingLink, createTicketCheckout, needsConfigurations,
  expireCheckout, refundTicket, retrieveAccountStatus, retrieveCheckout, type ConnectClient,
} from '../stripeConnect';

let failed = 0;
let passed = 0;
function check(ok: boolean, name: string, detail?: unknown): void {
  if (ok) { passed++; return; }
  failed++;
  process.stdout.write(`FAIL ${name}${detail === undefined ? '' : ` ${JSON.stringify(detail)}`}\n`);
}

interface Call { url: string; method: string; headers: Record<string, string>; body?: string }
const calls: Call[] = [];
let answer: { status: number; body: unknown } = { status: 200, body: {} };
const fake: FetchLike = async (url, init) => {
  calls.push({ url, method: init.method, headers: init.headers, body: init.body });
  if (!url.startsWith('https://api.stripe.com/')) throw new Error(`unexpected host ${url}`);
  return { ok: answer.status < 400, status: answer.status, json: async () => answer.body };
};
const client: ConnectClient = { secretKey: 'sk_test_fake', fetch: fake, apiVersion: '2026-11-18.endive' };
const last = (): Call => calls[calls.length - 1];
const form = (c: Call): URLSearchParams => new URLSearchParams(c.body ?? '');

async function main(): Promise<void> {
  // Account: v2, JSON, Stripe-Version, idempotent.
  answer = { status: 200, body: { id: 'acct_123' } };
  const id = await createConnectedAccount(client, { email: 'ana@mail.test', name: 'Ana', country: 'US' }, 'cue-acct-u1');
  const c = last();
  const body = JSON.parse(c.body ?? '{}') as Record<string, unknown>;
  check(id === 'acct_123', 'account id returned');
  check(c.url === 'https://api.stripe.com/v2/core/accounts' && c.method === 'POST', 'POST /v2/core/accounts', c.url);
  check(c.headers['Stripe-Version'] === '2026-11-18.endive' && c.headers['Content-Type'] === 'application/json', 'v2 headers', c.headers);
  check(c.headers['Idempotency-Key'] === 'cue-acct-u1', 'account creation idempotent');
  check(body.dashboard === 'full', 'full Stripe Dashboard (direct charges)', body.dashboard);
  check(JSON.stringify(body.defaults) === JSON.stringify({ responsibilities: { fees_collector: 'stripe', losses_collector: 'stripe' } }), 'Stripe collects fees and carries losses', body.defaults);
  check(JSON.stringify(body.configuration) === JSON.stringify({ merchant: { capabilities: { card_payments: { requested: true } } } }), 'merchant config with card payments');
  check(JSON.stringify((body.identity as Record<string, unknown>)?.country) === '"us"', 'country lower-cased');
  check(!('identity' in accountBody({ email: 'a@b.test', name: 'A' })), 'no country: Stripe asks during onboarding');
  check(!JSON.stringify(body).includes('"type"'), 'no legacy account type');

  // Onboarding link: configurations only for older pinned versions.
  answer = { status: 200, body: { url: 'https://connect.stripe.com/setup/x', expires_at: 1 } };
  const url = await createOnboardingLink(client, 'acct_123', 'https://cue.test/back', 'https://cue.test/again');
  const ob = JSON.parse(last().body ?? '{}') as { account: string; use_case: { type: string; account_onboarding: Record<string, unknown> } };
  check(url.startsWith('https://connect.stripe.com/'), 'onboarding url returned');
  check(ob.account === 'acct_123' && ob.use_case.type === 'account_onboarding', 'account_onboarding use case', ob);
  check(ob.use_case.account_onboarding.refresh_url === 'https://cue.test/again' && ob.use_case.account_onboarding.return_url === 'https://cue.test/back', 'return and refresh urls');
  check(!('configurations' in ob.use_case.account_onboarding), 'endive: no configurations sent');
  check(needsConfigurations('2025-12-15.preview') && !needsConfigurations('2026-11-18.endive'), 'older versions send configurations');
  await createOnboardingLink({ ...client, apiVersion: '2025-12-15.preview' }, 'acct_123', 'https://cue.test/back', 'https://cue.test/again');
  check(JSON.stringify(JSON.parse(last().body ?? '{}').use_case.account_onboarding.configurations) === '["merchant"]', 'preview: configurations merchant');

  // Capability status.
  answer = { status: 200, body: { configuration: { merchant: { capabilities: { card_payments: { status: 'active' } } } }, requirements: { entries: [] } } };
  const st = await retrieveAccountStatus(client, 'acct_123');
  check(st.cardPayments === 'active' && !st.requirementsDue, 'active, nothing due', st);
  check(last().method === 'GET' && last().url.includes('/v2/core/accounts/acct_123?include[0]=configuration.merchant&include[1]=requirements'), 'include indexed', last().url);
  check(accountStatusOf({ configuration: { merchant: { capabilities: { card_payments: { status: 'restricted' } } } }, requirements: { entries: [{}] } }).cardPayments === 'restricted', 'restricted read');
  check(accountStatusOf({}).cardPayments === 'unknown' && accountStatusOf({}).requirementsDue, 'missing = unknown and due');

  // Ticket checkout on the creator's account.
  answer = { status: 200, body: { id: 'cs_test_abc', url: 'https://checkout.stripe.com/c/pay/cs_test_abc' } };
  const co = await createTicketCheckout(client, 'acct_123', {
    registrantId: 'r1', webinarId: 'w1', title: 'Live class', mode: 'live', email: 'buyer@mail.test', price: 2000, currency: 'usd', fee: 100,
    expiresAt: 1_900_000_000_000, successUrl: 'https://cue.test/register/p?paid={CHECKOUT_SESSION_ID}', cancelUrl: 'https://cue.test/register/p?unpaid=1',
  }, 'cue-ticket-r1-first');
  const f = form(last());
  check(co.id === 'cs_test_abc', 'checkout id');
  check(last().headers['Stripe-Account'] === 'acct_123', 'direct charge: Stripe-Account header');
  check(last().headers['Idempotency-Key'] === 'cue-ticket-r1-first', 'checkout idempotent');
  check(last().headers['Content-Type'] === 'application/x-www-form-urlencoded' && !last().headers['Stripe-Version'], 'v1 form encoded');
  check(f.get('mode') === 'payment' && f.get('payment_intent_data[application_fee_amount]') === '100', 'payment mode with Cue fee', Object.fromEntries(f));
  check(f.get('line_items[0][price_data][unit_amount]') === '2000' && f.get('line_items[0][price_data][currency]') === 'usd', 'price and currency');
  check(f.get('metadata[registrantId]') === 'r1' && f.get('payment_intent_data[metadata][registrantId]') === 'r1' && f.get('metadata[kind]') === 'cue-ticket', 'ids in metadata');
  check(![...f.keys()].some((k) => k.startsWith('payment_method_types')), 'no payment_method_types');
  check(!f.has('automatic_tax[enabled]'), 'no automatic tax on the creator account (their registrations)');
  check(f.get('expires_at') === '1900000000' && f.get('customer_email') === 'buyer@mail.test', 'expiry and email');
  check(!(last().body ?? '').includes('card'), 'nothing about cards sent');
  await createTicketCheckout(client, 'acct_123', { registrantId: 'r2', webinarId: 'w1', title: 'T', mode: 'replay', email: 'b@mail.test', price: 2000, currency: 'usd', fee: 0, expiresAt: 1, successUrl: 's', cancelUrl: 'c' }, 'k');
  check(!form(last()).has('payment_intent_data[application_fee_amount]') && form(last()).get('line_items[0][price_data][product_data][name]') === 'Replay: T', '0% fee sends none; replay named');

  // Reading a checkout back and refunding.
  answer = { status: 200, body: { id: 'cs_test_abc', status: 'complete', payment_status: 'paid', payment_intent: 'pi_9', metadata: { registrantId: 'r1' } } };
  const snap = await retrieveCheckout(client, 'acct_123', 'cs_test_abc');
  check(snap?.paymentIntentId === 'pi_9' && snap.status === 'complete' && last().headers['Stripe-Account'] === 'acct_123' && last().method === 'GET', 'checkout read on the creator account', snap);
  answer = { status: 200, body: { id: 're_1', status: 'succeeded' } };
  const rs = await refundTicket(client, 'acct_123', 'pi_9', 'cue-refund-r1');
  const rf = form(last());
  check(rs === 'succeeded' && last().url.endsWith('/v1/refunds') && rf.get('payment_intent') === 'pi_9' && rf.get('refund_application_fee') === 'true', 'refund returns the fee', Object.fromEntries(rf));
  check(last().headers['Stripe-Account'] === 'acct_123' && last().headers['Idempotency-Key'] === 'cue-refund-r1', 'refund on the creator account, idempotent');

  answer = { status: 200, body: { id: 'cs_test_abc', status: 'expired' } };
  await expireCheckout(client, 'acct_123', 'cs_test_abc');
  check(last().method === 'POST' && last().url.endsWith('/v1/checkout/sessions/cs_test_abc/expire') && last().headers['Stripe-Account'] === 'acct_123' && last().headers['Idempotency-Key'] === 'cue-expire-cs_test_abc', 'expire on the creator account, idempotent', last().url);

  // Errors keep Stripe's message and code.
  answer = { status: 400, body: { error: { message: 'No such account', code: 'resource_missing' } } };
  const err = await retrieveAccountStatus(client, 'acct_x').then(() => null, (e: Error & { code?: string }) => e);
  check(err?.message === 'No such account' && err.code === 'resource_missing', 'error carried', err?.message);
  check(calls.every((x) => x.headers.Authorization === 'Bearer sk_test_fake'), 'every call uses the test key');

  process.stdout.write(`${failed ? 'FAILED' : 'ALL PASS'}: ${passed} passed, ${failed} failed\n`);
  process.exit(failed ? 1 : 0);
}

main().catch((e: Error) => { process.stdout.write(`FAIL crashed ${e.stack}\n`); process.exit(1); });
