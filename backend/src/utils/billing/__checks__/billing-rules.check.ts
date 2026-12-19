/**
 * Billing state machine (utils/billing/billingRules.ts), entitlement
 * resolution (effectivePlanId), the grace period, the not-set-up config and
 * the Billing page summary. Pure: no database, no env.
 *
 *   run: npx tsx src/utils/billing/__checks__/billing-rules.check.ts
 */
import { billingConfigFrom, planOfPrice, priceIdFor, type BillingSource } from '../../../config/billing';
import {
  applyCheckout, applyGraceSweep, applyInvoicePaid, applyPaymentFailed, applySubscription, effectivePlanId, graceEnds, mapStatus,
  type BillingState,
} from '../billingRules';
import { summarize } from '../billingSummary';
import { publicPlans } from '../publicPlans';
import { PLANS } from '../../../config/plans';
import { parseInvoice, parseSubscription, type SubscriptionSnap } from '../stripeObjects';

let failed = 0;
let passed = 0;
function check(ok: boolean, name: string, detail?: unknown): void {
  if (ok) { passed++; return; }
  failed++;
  process.stdout.write(`FAIL ${name}${detail === undefined ? '' : ` ${JSON.stringify(detail)}`}\n`);
}

const DAY = 86_400_000;
const src: BillingSource = {
  secretKey: 'sk_test_x', webhookSecret: 'whsec_x', portalConfig: '', trialDays: 14, graceDays: 7,
  prices: { creator: { month: 'price_cm', year: 'price_cy' }, pro: { month: 'price_pm', year: 'price_py' }, business: { month: 'price_bm' } },
};
const cfg = billingConfigFrom(src);
const t0 = new Date('2026-12-01T00:00:00Z');
const sec = (d: Date) => Math.floor(d.getTime() / 1000);

// Config: set up only with key, webhook secret and a price.
check(cfg.configured, 'configured with key, secret and prices');
check(!billingConfigFrom({ ...src, secretKey: '' }).configured, 'no secret key: not set up');
check(!billingConfigFrom({ ...src, webhookSecret: '' }).configured, 'no webhook secret: not set up');
check(!billingConfigFrom({ ...src, prices: {} }).configured, 'no prices: not set up');
check(priceIdFor(cfg, 'business', 'year') === undefined && priceIdFor(cfg, 'pro', 'year') === 'price_py', 'price lookup per plan and interval');
check(planOfPrice(cfg, 'price_cy')?.plan === 'creator' && planOfPrice(cfg, 'price_cy')?.interval === 'year' && planOfPrice(cfg, 'price_zz') === null, 'price back to plan');

// Stripe statuses.
check(mapStatus('incomplete_expired') === 'canceled' && mapStatus('weird') === 'incomplete' && mapStatus('past_due') === 'past_due', 'status mapping');

// Parsing both API shapes.
const subObj = (over: Record<string, unknown> = {}) => ({
  id: 'sub_1', object: 'subscription', status: 'active', customer: 'cus_1', cancel_at_period_end: false, metadata: { userId: 'u1' },
  items: { data: [{ id: 'si_1', price: { id: 'price_cm' }, current_period_end: sec(new Date(t0.getTime() + 30 * DAY)) }] }, ...over,
});
const snap = (over: Record<string, unknown> = {}): SubscriptionSnap => parseSubscription(subObj(over)) as SubscriptionSnap;
check(snap().currentPeriodEnd?.getTime() === t0.getTime() + 30 * DAY, 'period end from the item (2025+ API)');
check(snap({ current_period_end: sec(t0) }).currentPeriodEnd?.getTime() === t0.getTime(), 'period end from the subscription (older API)');
check(snap({ customer: { id: 'cus_9' } }).customerId === 'cus_9' && snap().itemId === 'si_1' && snap().userId === 'u1', 'expanded customer, item, metadata');
check(parseInvoice({ parent: { subscription_details: { subscription: 'sub_1' } } }).subscriptionId === 'sub_1' && parseInvoice({ subscription: 'sub_2' }).subscriptionId === 'sub_2', 'invoice subscription in both shapes');

// Entitlements.
check(effectivePlanId(undefined, undefined, 7, t0) === 'free', 'no record: free');
check(effectivePlanId('pro', undefined, 7, t0) === 'pro' && effectivePlanId('pro', { customerId: 'cus_1' }, 7, t0) === 'pro', 'no subscription status: the stored plan stays (not set up keeps everyone on their plan)');
check(effectivePlanId('free', { status: 'active', plan: 'pro' }, 7, t0) === 'pro', 'active: subscription plan');
check(effectivePlanId('free', { status: 'trialing', plan: 'creator' }, 7, t0) === 'creator', 'trialing: subscription plan');
for (const s of ['canceled', 'unpaid', 'incomplete', 'paused'] as const) check(effectivePlanId('pro', { status: s, plan: 'pro' }, 7, t0) === 'free', `${s}: free`);
const pastDue: BillingState = { status: 'past_due', plan: 'pro', pastDueSince: t0 };
check(effectivePlanId('pro', pastDue, 7, new Date(t0.getTime() + 6 * DAY)) === 'pro', 'past due inside grace keeps the plan');
check(effectivePlanId('pro', pastDue, 7, new Date(t0.getTime() + 7 * DAY)) === 'free', 'past due after grace is free');
check(graceEnds(pastDue, 7)?.getTime() === t0.getTime() + 7 * DAY && graceEnds({ status: 'active' }, 7) === null, 'grace end date');
check(effectivePlanId('free', { status: 'active' }, 7, t0) === 'free', 'unknown price: the stored plan');

// checkout.session.completed.
const afterCheckout = applyCheckout({}, { customerId: 'cus_1', subscriptionId: 'sub_1', userId: 'u1', mode: 'subscription' });
check(afterCheckout.changed && afterCheckout.next.customerId === 'cus_1' && afterCheckout.next.subscriptionId === 'sub_1' && !afterCheckout.notices.length, 'checkout links customer and subscription quietly');
check(!applyCheckout({}, { mode: 'payment', customerId: 'cus_1' }).changed, 'a non-subscription checkout is ignored');
const liveSub: BillingState = { customerId: 'cus_1', subscriptionId: 'sub_1', status: 'active', plan: 'creator' };
check(applyCheckout(liveSub, { customerId: 'cus_1', subscriptionId: 'sub_2', mode: 'subscription' }).next.subscriptionId === 'sub_1', 'a live subscription id is kept');

// customer.subscription.created / updated / deleted.
const created = applySubscription({ customerId: 'cus_1', subscriptionId: 'sub_1' }, snap({ status: 'trialing', trial_end: sec(new Date(t0.getTime() + 14 * DAY)) }), sec(t0), cfg, t0);
check(created.next.status === 'trialing' && created.next.plan === 'creator' && created.next.interval === 'month' && created.next.trialUsed === true && created.next.itemId === 'si_1', 'created (trial): plan, interval, trial used', created.next);
check(created.notices.length === 1 && created.notices[0].kind === 'started', 'created sends "started" once', created.notices);
const active = applySubscription(created.next, snap(), sec(t0) + 10, cfg, t0);
check(active.next.status === 'active' && !active.notices.length, 'trial to active: no second "started"', active.notices);
const upgraded = applySubscription(active.next, snap({ items: { data: [{ id: 'si_1', price: { id: 'price_py' } }] } }), sec(t0) + 20, cfg, t0);
check(upgraded.next.plan === 'pro' && upgraded.next.interval === 'year' && upgraded.notices[0]?.kind === 'changed', 'plan change noticed', upgraded.notices);
const stale = applySubscription(upgraded.next, snap({ status: 'canceled' }), sec(t0) + 5, cfg, t0);
check(!stale.changed && stale.next.status === 'active', 'an older event arriving late is ignored');
const cancelling = applySubscription(upgraded.next, snap({ cancel_at_period_end: true, items: { data: [{ id: 'si_1', price: { id: 'price_py' } }] } }), sec(t0) + 30, cfg, t0);
check(cancelling.next.cancelAtPeriodEnd === true && cancelling.next.status === 'active' && effectivePlanId('free', cancelling.next, 7, t0) === 'pro', 'cancel at period end keeps the plan until then');
const deleted = applySubscription(cancelling.next, snap({ status: 'canceled' }), sec(t0) + 40, cfg, t0);
check(deleted.next.status === 'canceled' && effectivePlanId('pro', deleted.next, 7, t0) === 'free' && deleted.notices.some((n) => n.kind === 'canceled'), 'deleted: free and "canceled" sent');
check(!applySubscription(liveSub, { ...snap({ status: 'canceled' }), id: 'sub_old' }, sec(t0) + 50, cfg, t0).changed, 'an old subscription ending does not touch the live one');
const again = applySubscription(deleted.next, { ...snap(), id: 'sub_2' }, sec(t0) + 60, cfg, t0);
check(again.next.subscriptionId === 'sub_2' && again.next.status === 'active' && again.notices[0]?.kind === 'started' && again.next.trialUsed === true, 'a new subscription after cancel starts again; trial stays used');

// invoice.payment_failed and invoice.paid; the grace period.
const failedOnce = applyPaymentFailed(active.next, { subscriptionId: 'sub_1', attempt: 1, hostedUrl: 'https://pay' }, 7, t0);
check(failedOnce.next.status === 'past_due' && failedOnce.next.pastDueSince?.getTime() === t0.getTime(), 'payment failed: past due from now');
check(failedOnce.notices[0]?.kind === 'payment_failed' && failedOnce.notices[0].kind === 'payment_failed' && failedOnce.notices[0].graceEnds.getTime() === t0.getTime() + 7 * DAY, 'payment failed email names the grace end');
const failedTwice = applyPaymentFailed(failedOnce.next, { subscriptionId: 'sub_1', attempt: 2 }, 7, new Date(t0.getTime() + 3 * DAY));
check(!failedTwice.notices.length && failedTwice.next.pastDueSince?.getTime() === t0.getTime(), 'a retry failing again: no second email, grace not restarted');
const subPastDueFirst = applySubscription(active.next, snap({ status: 'past_due' }), sec(t0) + 15, cfg, t0);
const thenInvoice = applyPaymentFailed(subPastDueFirst.next, { subscriptionId: 'sub_1', attempt: 1 }, 7, t0);
check(!subPastDueFirst.notices.length && thenInvoice.notices[0]?.kind === 'payment_failed', 'subscription past_due before the invoice event: the invoice still emails once');
check(!applyPaymentFailed(active.next, { subscriptionId: 'sub_other', attempt: 1 }, 7, t0).changed, 'a failure on another subscription is ignored');
const paid = applyInvoicePaid(failedTwice.next, { subscriptionId: 'sub_1', attempt: 1 });
check(paid.next.status === 'active' && !paid.next.pastDueSince && !paid.next.failureNotifiedAt && paid.notices[0]?.kind === 'recovered', 'invoice paid: back to active, told');
check(!applyInvoicePaid(active.next, { subscriptionId: 'sub_1', attempt: 1 }).changed, 'a normal renewal paid changes nothing');
check(!applyGraceSweep(failedOnce.next, 7, new Date(t0.getTime() + 6 * DAY)).changed, 'sweep inside grace: nothing');
const swept = applyGraceSweep(failedOnce.next, 7, new Date(t0.getTime() + 8 * DAY));
check(swept.changed && swept.notices[0]?.kind === 'downgraded' && Boolean(swept.next.graceEndedAt), 'sweep after grace: told once');
check(!applyGraceSweep(swept.next, 7, new Date(t0.getTime() + 9 * DAY)).changed, 'sweep never tells twice');
const recovered = applyInvoicePaid(swept.next, { subscriptionId: 'sub_1', attempt: 4 });
check(effectivePlanId('free', recovered.next, 7, new Date(t0.getTime() + 9 * DAY)) === 'creator' && !recovered.next.graceEndedAt, 'paying after the grace brings the plan back');

// Billing page summary.
const off = summarize(billingConfigFrom({ ...src, secretKey: '' }), { plan: 'creator' }, t0);
check(!off.configured && off.message === 'Paid plans are coming soon to Cue.' && off.effectivePlan === 'creator' && !off.canManage && off.offered.pro.length === 0, 'not set up: message, current plan kept, nothing offered', off);
const on = summarize(cfg, { plan: 'free', billing: failedOnce.next }, t0);
check(on.configured && on.canManage && on.subscription?.status === 'past_due' && on.subscription.graceEnds?.getTime() === t0.getTime() + 7 * DAY, 'set up: subscription and grace shown');
check(on.offered.business.join() === 'month' && on.offered.creator.join() === 'month,year', 'only priced intervals are offered');

// Cancel at the end of the period and reactivate (Settings or the portal): told once each way, plan kept until the end.
const live = applySubscription({}, snap({ items: { data: [{ id: 'si_1', price: { id: 'price_pm', unit_amount: 5900, currency: 'usd' }, quantity: 1, current_period_end: sec(new Date(t0.getTime() + 30 * DAY)) }] } }), sec(t0), src, t0).next;
check(live.amount === 5900 && live.currency === 'usd', 'list price and currency kept from the item', live);
const ending = applySubscription(live, snap({ cancel_at_period_end: true, items: { data: [{ id: 'si_1', price: { id: 'price_pm' }, current_period_end: sec(new Date(t0.getTime() + 30 * DAY)) }] } }), sec(t0) + 5, src, t0);
check(ending.notices.length === 1 && ending.notices[0].kind === 'cancel_scheduled' && ending.next.cancelAtPeriodEnd === true, 'cancel at period end: one confirmation', ending.notices);
check(effectivePlanId('free', ending.next, 7, new Date(t0.getTime() + 29 * DAY)) === 'pro', 'a cancelled plan keeps working until its end date');
check(applySubscription(ending.next, snap({ cancel_at_period_end: true, items: { data: [{ id: 'si_1', price: { id: 'price_pm' } }] } }), sec(t0) + 6, src, t0).notices.length === 0, 'the same cancel again (the webhook after Settings) sends nothing');
const back = applySubscription(ending.next, snap({ items: { data: [{ id: 'si_1', price: { id: 'price_pm' } }] } }), sec(t0) + 7, src, t0);
check(back.notices.length === 1 && back.notices[0].kind === 'reactivated' && !back.next.cancelAtPeriodEnd, 'reactivate: one email, renews again', back.notices);
const switched = applySubscription(ending.next, snap({ items: { data: [{ id: 'si_1', price: { id: 'price_cm' } }] } }), sec(t0) + 8, src, t0);
check(switched.notices.map((n) => n.kind).join() === 'changed', 'choosing another plan undoes the cancel with the plan-change email only', switched.notices);
check(applySubscription(ending.next, snap({ status: 'canceled', cancel_at_period_end: true }), sec(t0) + 9, src, t0).notices.map((n) => n.kind).join() === 'canceled', 'the end itself is told once');

// The public plan list is the paid plans of plans.ts as they are, and the 14-day trial (no free plan).
const pub = publicPlans(cfg);
check(pub.plans.map((p) => p.id).join() === 'creator,pro,business' && pub.plans.every((p) => JSON.stringify(p) === JSON.stringify(PLANS[p.id])) && pub.trialDays === 14 && pub.trial.id === 'trial' && pub.keepDays === 90, 'public plans: the paid plans as plans.ts has them, and the trial');
const pubOff = publicPlans(billingConfigFrom({ ...src, secretKey: '' }));
check(!pubOff.configured && pubOff.trialDays === 14 && pubOff.offered.pro.length === 0, 'not set up: the trial still runs (it needs no card), nothing can be bought');

process.stdout.write(`billing-rules: ${passed} passed, ${failed} failed\n`);
process.exit(failed ? 1 : 0);
