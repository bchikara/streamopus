/**
 * Tips and memberships, the pure parts: amounts are never taken from the
 * browser unchecked, the fee is whole cents below the amount, the tip state
 * machine (one alert, repeats and late events change nothing, refunds and
 * disputes), tier rules (a tier with members keeps its price), membership
 * access (ends at the period end of a cancel, past_due keeps it while Stripe
 * retries), the renewal reminder window, members-only settings, the Stripe
 * bodies (no payment_method_types, no automatic tax, application fees) and
 * how Connect events about tips and memberships are read.
 *
 *   run: npx tsx src/utils/payments/__checks__/money-rules.check.ts
 */
import { platformFee, readTipAmount, sanitizeTipSettings, stepTip, TIP_DEFAULTS, tipSettingsOf, tipTotals } from '../tipRules';
import { memberHasAccess, memberReminderDue, memberStatusOf, sanitizeMembersOnly, sanitizeTier, tierOpens } from '../memberRules';
import { parseConnectEvent } from '../connectEvents';
import { memberCheckoutParams, portalConfigParams, subSnapOf, tipCheckoutParams } from '../../../services/money/moneyStripe';
import { formEncode } from '../../../services/billing/stripeApi';

let failed = 0;
let passed = 0;
function check(ok: boolean, name: string, detail?: unknown): void {
  if (ok) { passed++; return; }
  failed++;
  process.stdout.write(`FAIL ${name}${detail === undefined ? '' : ` ${JSON.stringify(detail)}`}\n`);
}

// Amounts: whole cents within 1.00 - 500.00; strings, fractions and negatives refused.
check(readTipAmount(500).ok, '5.00 is a tip');
for (const bad of [99, 50_001, 5.5, -500, '500', null, Number.NaN, Infinity]) check(!readTipAmount(bad).ok, `refuses ${String(bad)}`);
check(platformFee(1000, 5) === 50 && platformFee(100, 0) === 0 && platformFee(100, 50) === 50 && platformFee(1, 50) === 0, 'fee is whole cents below the amount');

// Settings.
const s1 = sanitizeTipSettings({ enabled: true, presets: [1000, 300, 300] }, TIP_DEFAULTS);
check(typeof s1 !== 'string' && s1.presets.join() === '300,1000' && s1.enabled, 'presets deduped and sorted', s1);
check(typeof sanitizeTipSettings({ presets: [50] }, TIP_DEFAULTS) === 'string', 'a preset under the minimum is refused');
check(typeof sanitizeTipSettings({ presets: [100, 200, 300, 400, 500] }, TIP_DEFAULTS) === 'string', 'five presets refused');
check(typeof sanitizeTipSettings({ currency: 'btc' }, TIP_DEFAULTS) === 'string', 'unknown currency refused');
check(typeof sanitizeTipSettings({ price: 1 }, TIP_DEFAULTS) === 'string', 'unknown key refused');
check(tipSettingsOf({ presets: 'x', enabled: 'yes' }).presets.length === 4, 'broken stored settings read as defaults');

// Tip state machine.
let st = stepTip('pending', { kind: 'checkout-completed', paid: true });
check(st?.next === 'paid' && st.alert, 'pending -> paid alerts');
check(stepTip('paid', { kind: 'checkout-completed', paid: true }) === null, 'a repeated completion changes nothing (one alert)');
check(stepTip('pending', { kind: 'checkout-completed', paid: false }) === null, 'a delayed method waits');
st = stepTip('pending', { kind: 'async-succeeded' });
check(st?.next === 'paid' && st.alert, 'delayed method paid alerts');
check(stepTip('paid', { kind: 'checkout-expired' }) === null, 'a late expiry never undoes a paid tip');
check(stepTip('paid', { kind: 'refunded', full: false }) === null, 'a partial refund keeps the tip');
check(stepTip('paid', { kind: 'refunded', full: true })?.next === 'refunded', 'a full refund');
check(stepTip('paid', { kind: 'dispute-opened' })?.next === 'disputed' && stepTip('disputed', { kind: 'dispute-closed', won: true })?.next === 'paid', 'dispute and won back');
check(stepTip('refunded', { kind: 'dispute-closed', won: true }) === null, 'won dispute after refund changes nothing');
const tot = tipTotals([{ status: 'paid', amount: 500, fee: 25 }, { status: 'refunded', amount: 1000, fee: 50 }, { status: 'paid', amount: 300, fee: 15 }]);
check(tot.count === 2 && tot.gross === 800 && tot.fees === 40 && tot.net === 760, 'totals count paid tips only', tot);

// Tiers.
const tier = sanitizeTier({ name: ' Backstage ', price: 500, currency: 'usd', perks: 'Early replays' }, null);
check(typeof tier !== 'string' && tier.name === 'Backstage', 'a tier', tier);
check(typeof sanitizeTier({ name: 'x', price: 50, currency: 'usd' }, null) === 'string', 'price under 1.00 refused');
check(typeof sanitizeTier({ name: 'x', price: 500.5, currency: 'usd' }, null) === 'string', 'fractional cents refused');
check(typeof sanitizeTier({ name: '', price: 500 }, null) === 'string', 'a name is needed');
if (typeof tier !== 'string') {
  check(typeof sanitizeTier({ price: 900 }, tier, true) === 'string', 'a tier with members keeps its price');
  const renamed = sanitizeTier({ name: 'VIP' }, tier, true);
  check(typeof renamed !== 'string' && renamed.price === 500 && renamed.name === 'VIP', 'a tier with members can be renamed');
}

// Membership status and access.
check(memberStatusOf('trialing') === 'active' && memberStatusOf('past_due') === 'past_due' && memberStatusOf('unpaid') === 'canceled' && memberStatusOf('weird') === null, 'Stripe statuses map');
const now = new Date('2027-01-10T12:00:00Z');
const later = new Date('2027-01-20T00:00:00Z');
const earlier = new Date('2027-01-05T00:00:00Z');
check(memberHasAccess({ status: 'active', currentPeriodEnd: later }, now), 'active opens');
check(memberHasAccess({ status: 'past_due', currentPeriodEnd: earlier }, now), 'past_due keeps access while Stripe retries');
check(memberHasAccess({ status: 'active', currentPeriodEnd: later, cancelAtPeriodEnd: true }, now), 'a cancelled membership keeps access to the period end');
check(!memberHasAccess({ status: 'active', currentPeriodEnd: earlier, cancelAtPeriodEnd: true }, now), 'and loses it after, even before Stripe says so');
check(!memberHasAccess({ status: 'canceled', currentPeriodEnd: later }, now) && !memberHasAccess({ status: 'pending' }, now) && !memberHasAccess(null, now), 'canceled, pending and none never open');

// Reminders: 3 days before a monthly renewal, never when set to end.
const in2 = new Date(now.getTime() + 2 * 86_400_000);
check(memberReminderDue({ status: 'active', currentPeriodEnd: in2 }, now), 'reminder due 2 days before');
check(!memberReminderDue({ status: 'active', currentPeriodEnd: in2, cancelAtPeriodEnd: true }, now), 'no reminder when set to end');
check(!memberReminderDue({ status: 'active', currentPeriodEnd: later }, now), 'no reminder 10 days before');

// Members-only.
check(typeof sanitizeMembersOnly({ only: true }, []) === 'string', 'members-only needs a tier');
check(typeof sanitizeMembersOnly({ only: true, tierIds: ['someone-else'] }, ['mine']) === 'string', "another creator's tier refused");
const mo = sanitizeMembersOnly({ only: true, tierIds: ['mine'] }, ['mine', 'other']);
check(typeof mo !== 'string' && tierOpens(mo, 'mine') && !tierOpens(mo, 'other'), 'a show for one tier');
check(tierOpens({ only: true, tierIds: [] }, 'any'), 'no tiers listed = any tier');

// Stripe bodies.
const tipBody = formEncode(tipCheckoutParams({ tipId: 't1', creatorName: 'Sam', amount: 500, currency: 'usd', fee: 25, expiresAt: Date.now() + 1e6, successUrl: 'https://a/s', cancelUrl: 'https://a/c' }));
check(tipBody.includes('application_fee_amount%5D=25') && tipBody.includes('metadata%5Bkind%5D=cue-tip') && !tipBody.includes('payment_method_types') && !tipBody.includes('automatic_tax'), 'tip checkout: fee, kind, no method list, no tax', tipBody);
const memBody = formEncode(memberCheckoutParams({ membershipId: 'm1', tierName: 'VIP', creatorName: 'Sam', price: 500, currency: 'usd', feePercent: 5, email: 'a@b.c', expiresAt: Date.now() + 1e6, successUrl: 'https://a/s', cancelUrl: 'https://a/c' }));
check(memBody.includes('mode=subscription') && memBody.includes('application_fee_percent%5D=5') && memBody.includes('recurring%5D%5Binterval%5D=month') && memBody.includes('subscription_data%5Bmetadata%5D%5BmembershipId%5D=m1') && !memBody.includes('payment_method_types'), 'member checkout: monthly, fee percent, metadata', memBody);
const portal = formEncode(portalConfigParams('Sam'));
check(portal.includes('subscription_cancel%5D%5Bmode%5D=at_period_end'), 'portal cancels at the period end, never at once');

// Events.
const ev = (type: string, object: Record<string, unknown>, account?: string) => parseConnectEvent({ id: 'evt_1', object: 'event', type, created: 1, account, data: { object } });
const t = ev('checkout.session.completed', { id: 'cs_1', payment_status: 'paid', payment_intent: 'pi_1', metadata: { kind: 'cue-tip', tipId: 't1' } }, 'acct_1');
check(t?.kind === 'money' && t.money.target === 'tip' && t.money.tipId === 't1' && t.money.paymentIntentId === 'pi_1', 'tip checkout event', t);
const mc = ev('checkout.session.completed', { id: 'cs_2', subscription: 'sub_1', customer: 'cus_1', metadata: { kind: 'cue-member', membershipId: 'm1' } }, 'acct_1');
check(mc?.kind === 'money' && mc.money.target === 'member-checkout' && mc.money.subscriptionId === 'sub_1', 'member checkout event', mc);
const tk = ev('checkout.session.completed', { id: 'cs_3', payment_status: 'paid', metadata: { kind: 'cue-ticket', registrantId: 'r1' } }, 'acct_1');
check(tk?.kind === 'ticket', 'tickets still read as tickets');
const inv = ev('invoice.payment_failed', { id: 'in_1', parent: { subscription_details: { subscription: 'sub_9' } } });
check(inv?.kind === 'money' && inv.money.target === 'invoice' && inv.money.subscriptionId === 'sub_9', 'invoice (newer shape) names its subscription', inv);
const snap = subSnapOf({ id: 'sub_1', object: 'subscription', status: 'active', customer: 'cus_1', cancel_at_period_end: false, items: { data: [{ current_period_end: 2000 }] }, metadata: { membershipId: 'm1' } });
check(snap?.periodEnd === 2000 && snap.membershipId === 'm1' && !snap.cancelAtPeriodEnd, 'subscription snapshot reads the item period end', snap);
check(subSnapOf({ id: 'x', object: 'invoice' }) === null, 'not a subscription');

process.stdout.write(`${failed ? 'FAILED' : 'ALL PASS'}: ${passed} passed, ${failed} failed\n`);
process.exit(failed ? 1 : 0);
