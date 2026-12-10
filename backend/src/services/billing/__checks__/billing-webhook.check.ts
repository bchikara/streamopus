/**
 * Webhook processing (services/billing/webhook.ts) over in-memory fakes:
 * idempotency by event id, a failed apply releasing its claim for Stripe's
 * retry, the account lookup order, the plan written with the state, emails
 * sent per notice (rendered by billingEmails.ts). No database, no network.
 *
 *   run: npx tsx src/services/billing/__checks__/billing-webhook.check.ts
 */
import { billingConfigFrom } from '../../../config/billing';
import type { PlanId } from '../../../config/plans';
import type { BillingState, Notice } from '../../../utils/billing/billingRules';
import { parseEvent, type StripeEvent } from '../../../utils/billing/stripeObjects';
import { billingLinksFor, billingMail } from '../billingEmails';
import { processEvent, type BillingAccount, type EventRecord, type WebhookDeps } from '../webhook';

let failed = 0;
let passed = 0;
function check(ok: boolean, name: string, detail?: unknown): void {
  if (ok) { passed++; return; }
  failed++;
  process.stdout.write(`FAIL ${name}${detail === undefined ? '' : ` ${JSON.stringify(detail)}`}\n`);
}

const cfg = billingConfigFrom({
  secretKey: 'sk_test_x', webhookSecret: 'whsec_x', portalConfig: '', trialDays: 0, graceDays: 7,
  prices: { creator: { month: 'price_cm' }, pro: { month: 'price_pm' } },
});
const now = new Date('2026-12-01T00:00:00Z');
const sec = Math.floor(now.getTime() / 1000);

function fakes() {
  const events = new Map<string, EventRecord | 'processing'>();
  const users = new Map<string, { email: string; name: string; plan: PlanId; billing: BillingState }>([['u1', { email: 'ana@mail.com', name: 'Ana Lima', plan: 'free', billing: {} }]]);
  const sent: Notice[] = [];
  let failNextSave = false;
  const deps: WebhookDeps = {
    cfg, now: () => now,
    claim: async (e) => { if (events.has(e.id)) return false; events.set(e.id, 'processing'); return true; },
    finish: async (e, r) => { events.set(e.id, r); },
    release: async (id) => { events.delete(id); },
    findAccount: async (q) => {
      for (const [id, u] of users) {
        if (q.userId === id || (q.subscriptionId && u.billing.subscriptionId === q.subscriptionId) || (q.customerId && u.billing.customerId === q.customerId)) {
          return { userId: id, email: u.email, name: u.name, plan: u.plan, billing: u.billing } satisfies BillingAccount;
        }
      }
      return null;
    },
    saveAccount: async (id, billing, plan) => {
      if (failNextSave) { failNextSave = false; throw new Error('db down'); }
      const u = users.get(id);
      if (u) { u.billing = billing; u.plan = plan; }
    },
    notify: async (_a, notices) => { sent.push(...notices); },
  };
  return { deps, events, users, sent, failSave: () => { failNextSave = true; } };
}

function last<T>(xs: T[]): T | undefined { return xs[xs.length - 1]; }

const ev = (id: string, type: string, object: Record<string, unknown>, created = sec): StripeEvent =>
  parseEvent({ id, object: 'event', type, created, data: { object } }) as StripeEvent;
const sub = (status: string, price = 'price_cm', extra: Record<string, unknown> = {}) => ({
  id: 'sub_1', object: 'subscription', status, customer: 'cus_1', metadata: { userId: 'u1' }, cancel_at_period_end: false,
  items: { data: [{ id: 'si_1', price: { id: price }, current_period_end: sec + 30 * 86400 }] }, ...extra,
});

async function main(): Promise<void> {
  check(parseEvent({ id: 'evt', type: 'x', created: 1, data: { object: {} } }) === null, 'a body that is not an event is refused');

  const f = fakes();
  const checkout = ev('evt_1', 'checkout.session.completed', { object: 'checkout.session', mode: 'subscription', client_reference_id: 'u1', customer: 'cus_1', subscription: 'sub_1' });
  check(await processEvent(checkout, f.deps) === 'applied', 'checkout applied');
  check(f.users.get('u1')?.billing.customerId === 'cus_1' && f.users.get('u1')?.plan === 'free', 'checkout links the customer, plan unchanged until the subscription');
  check(await processEvent(checkout, f.deps) === 'duplicate', 'the same event again is a duplicate');

  const created = ev('evt_2', 'customer.subscription.created', sub('active'), sec + 1);
  check(await processEvent(created, f.deps) === 'applied', 'subscription created applied');
  check(f.users.get('u1')?.plan === 'creator' && f.users.get('u1')?.billing.status === 'active', 'account on Creator, active');
  check(f.sent.length === 1 && f.sent[0].kind === 'started', 'one "started" email', f.sent);
  check(await processEvent(created, f.deps) === 'duplicate' && f.sent.length === 1, 'a redelivered event sends nothing again');

  // A failure part-way releases the claim; Stripe's retry then applies it.
  const updated = ev('evt_3', 'customer.subscription.updated', sub('active', 'price_pm'), sec + 2);
  f.failSave();
  let threw = false;
  try { await processEvent(updated, f.deps); } catch { threw = true; }
  check(threw && !f.events.has('evt_3') && f.users.get('u1')?.plan === 'creator', 'a failed apply throws (500) and releases the claim');
  check(await processEvent(updated, f.deps) === 'applied' && f.users.get('u1')?.plan === 'pro', 'the retry applies the upgrade');
  check(last(f.sent)?.kind === 'changed', 'plan change email');

  // Out of order: an older update arriving now is stored as ignored.
  check(await processEvent(ev('evt_old', 'customer.subscription.updated', sub('active', 'price_cm'), sec), f.deps) === 'ignored' && f.users.get('u1')?.plan === 'pro', 'stale update ignored');
  const rec = f.events.get('evt_old');
  check(typeof rec === 'object' && rec.state === 'ignored', 'ignored events are still recorded');

  // Payment failure, grace, recovery. Invoices find the account by subscription.
  check(await processEvent(ev('evt_4', 'invoice.payment_failed', { object: 'invoice', customer: 'cus_1', subscription: 'sub_1', attempt_count: 1, hosted_invoice_url: 'https://invoice' }), f.deps) === 'applied', 'payment failed applied');
  check(f.users.get('u1')?.billing.status === 'past_due' && f.users.get('u1')?.plan === 'pro', 'past due keeps the plan during grace');
  check(last(f.sent)?.kind === 'payment_failed', 'payment failed email');
  check(await processEvent(ev('evt_5', 'invoice.paid', { object: 'invoice', customer: 'cus_1', parent: { subscription_details: { subscription: 'sub_1' } } }), f.deps) === 'applied', 'invoice paid (new API shape) applied');
  check(f.users.get('u1')?.billing.status === 'active' && last(f.sent)?.kind === 'recovered', 'back to active, told');

  // Deleted: Free.
  check(await processEvent(ev('evt_6', 'customer.subscription.deleted', sub('canceled', 'price_pm'), sec + 10), f.deps) === 'applied', 'deleted applied');
  check(f.users.get('u1')?.plan === 'free' && last(f.sent)?.kind === 'canceled', 'deleted: Free and told');

  // Unknown account and unhandled types are recorded and ignored (Stripe gets 200, no retries).
  check(await processEvent(ev('evt_7', 'invoice.paid', { object: 'invoice', customer: 'cus_nobody', subscription: 'sub_nobody' }), f.deps) === 'ignored', 'unknown account ignored');
  check(await processEvent(ev('evt_8', 'customer.created', { object: 'customer', id: 'cus_1' }), f.deps) === 'ignored', 'unhandled type ignored');

  // Email rendering.
  const L = billingLinksFor('https://x');
  const mail = billingMail({ kind: 'payment_failed', graceEnds: new Date('2026-12-08T00:00:00Z') }, 'Ana <Lima>', billingLinksFor('https://app.test'));
  check(mail.subject === 'Your payment did not go through' && mail.text.includes('December 8, 2026') && mail.html.includes('Ana') && !mail.html.includes('<Lima>'), 'payment failed email: date, escaped name', mail.text);
  const kinds: Notice[] = [{ kind: 'started', plan: 'pro' }, { kind: 'started', plan: 'pro', trialEnd: now }, { kind: 'changed', from: 'creator', to: 'pro' }, { kind: 'recovered' }, { kind: 'canceled', plan: 'pro' }, { kind: 'downgraded', plan: 'pro' },
    { kind: 'cancel_scheduled', plan: 'pro', endsAt: now }, { kind: 'reactivated', plan: 'pro', renewsAt: now },
    { kind: 'renewal_reminder', plan: 'pro', interval: 'year', renewsAt: now, amount: { cents: 59000, currency: 'usd' } }, { kind: 'trial_ending', plan: 'pro', trialEnd: now }];
  check(kinds.every((k) => { const m = billingMail(k, undefined, L); return m.subject.length > 0 && m.html.includes('https://x') && !/[^\x20-\x7E\n’]/.test(m.text); }), 'every email renders with the link and plain text');
  check(billingMail({ kind: 'started', plan: 'pro', trialEnd: now }, 'A', L).text.includes('free trial'), 'trial start mentions the trial');
  const renew = billingMail({ kind: 'renewal_reminder', plan: 'pro', interval: 'year', renewsAt: new Date('2027-01-05T00:00:00Z'), amount: { cents: 59000, currency: 'usd' } }, 'A', L);
  check(renew.text.includes('$590.00') && renew.text.includes('January 5, 2027') && renew.text.includes(L.cancel) && renew.text.includes(L.plan), 'renewal reminder: amount, date, manage and cancel links', renew.text);
  const est = billingMail({ kind: 'renewal_reminder', plan: 'pro', renewsAt: now, amount: { cents: 5900, currency: 'usd', estimate: true } }, 'A', L);
  check(est.text.includes('$59.00 plus any tax'), 'list price is marked as before tax');
  const ends = billingMail({ kind: 'cancel_scheduled', plan: 'pro', endsAt: new Date('2027-01-05T00:00:00Z') }, 'A', L);
  check(ends.text.includes('January 5, 2027') && ends.text.includes(L.reactivate) && ends.text.includes(L.download) && /stays in your account/.test(ends.text), 'cancel confirmation: end date, content kept, download, reactivate', ends.text);
  check(['canceled', 'downgraded'].every((k) => billingMail({ kind: k as 'canceled' }, 'A', L).text.includes(L.download)), 'plan ended emails offer the download');

  process.stdout.write(`billing-webhook: ${passed} passed, ${failed} failed\n`);
  process.exit(failed ? 1 : 0);
}

void main();
