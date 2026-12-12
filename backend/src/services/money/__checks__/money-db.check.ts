/**
 * Tips and memberships against a real local Mongo, with Stripe Connect
 * answered by the in-process fake (services/payments/stub/fakeConnect.ts; no
 * network, no money) and its events delivered through the real Connect event
 * code. Covers: amounts checked on the server, blocked words masked, a tip
 * paid once and alerted once into a live studio, signed and idempotent
 * webhooks, events from another creator's account refused, refunds only by
 * the creator, tiers that keep their price, joining at the stored price,
 * members-only shows opening only for members, one-click cancel keeping
 * access to the period end then ending it, one email per change, renewal
 * reminders once and never when set to end, member badges in chat, and a
 * creator's account deletion ending their members' subscriptions.
 *
 *   run:   npx tsx src/services/money/__checks__/money-db.check.ts
 *   needs: a mongod (CHECK_MONGO_URI's server, own database per run, dropped
 *          at the end) and a throwaway redis-server at REDIS_HOST/REDIS_PORT.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import dotenv from 'dotenv';
const OUTBOX = fs.mkdtempSync(path.join(os.tmpdir(), 'cue-money-outbox-'));
process.env.EMAIL_MODE = 'outbox';
process.env.EMAIL_OUTBOX_DIR = OUTBOX;
dotenv.config();
import mongoose from 'mongoose';
import type { Request, Response } from 'express';
import { closeCheckDb, openCheckDb } from '../../../utils/__checks__/checkDb';
import { signedHeader } from '../../../utils/billing/stripeSignature';

const SECRET = 'whsec_test_money';
let failed = 0;
let passed = 0;
function check(ok: boolean, name: string, detail?: unknown): void {
  if (ok) { passed++; return; }
  failed++;
  process.stdout.write(`FAIL ${name}${detail === undefined ? '' : ` ${JSON.stringify(detail)}`}\n`);
}
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

interface Res { code: number; body: Record<string, unknown> }
function fakeRes(): { res: Response; out: Res } {
  const out: Res = { code: 200, body: {} };
  const res = { status(c: number) { out.code = c; return res; }, json(b: Record<string, unknown>) { out.body = b; return res; }, setHeader() { return res; } };
  return { res: res as unknown as Response, out };
}
let evt = 0;
async function hook(type: string, object: Record<string, unknown>, account: string, opts: { created?: number; secret?: string } = {}): Promise<Res> {
  const { connectWebhook } = await import('../../../controllers/paymentsController');
  const raw = Buffer.from(JSON.stringify({ id: `evt_money_${++evt}`, object: 'event', type, created: opts.created ?? Math.floor(Date.now() / 1000), account, data: { object } }));
  const req = { body: raw, headers: { 'stripe-signature': signedHeader(raw, opts.secret ?? SECRET, Math.floor(Date.now() / 1000)) } } as unknown as Request;
  const { res, out } = fakeRes();
  await connectWebhook(req, res);
  return out;
}
const mails = (to: string, kind?: string): number => fs.readdirSync(OUTBOX).filter((f) => f.endsWith('.json'))
  .map((f) => JSON.parse(fs.readFileSync(path.join(OUTBOX, f), 'utf8')) as { to: string; kind?: string })
  .filter((m) => m.to === to && (!kind || m.kind === kind)).length;
const csOf = (url: string): string => url.split('/').pop() ?? '';

async function main(): Promise<void> {
  await openCheckDb('money');
  const { paymentsConfigFrom, setPaymentsConfigForChecks, STUB_CONNECT_KEY } = await import('../../../config/payments');
  setPaymentsConfigForChecks(paymentsConfigFrom({ secretKey: STUB_CONNECT_KEY, webhookSecret: SECRET, feePercent: 5, apiVersion: '2026-11-18.endive', tipFeePercent: 5, memberFeePercent: 10 }));
  const ctx = await setup();
  try {
    await tips(ctx);
    await memberships(ctx);
    await reminders(ctx);
    await sameEmail(ctx);
    await deletion(ctx);
    await backstop(ctx);
  } finally {
    await closeCheckDb();
    fs.rmSync(OUTBOX, { recursive: true, force: true });
  }
  process.stdout.write(`${failed ? 'FAILED' : 'ALL PASS'}: ${passed} passed, ${failed} failed\n`);
  process.exit(failed ? 1 : 0);
}

type Ctx = Awaited<ReturnType<typeof setup>>;

async function setup() {
  const User = (await import('../../../models/User')).default;
  const PayoutAccount = (await import('../../../models/PayoutAccount')).default;
  const models = await Promise.all([
    import('../../../models/CreatorMoney'), import('../../../models/Tip'), import('../../../models/MemberTier'), import('../../../models/Membership'),
    import('../../../models/Registrant'), import('../../../models/Webinar'),
  ]);
  for (const m of models) await m.default.init();
  await (await import('../../../models/LifecycleSend')).LifecycleSend.init();
  await (await import('../../../models/BillingEvent')).BillingEvent.init();
  const mk = (name: string, email: string) => User.create({ name, email, password: 'Passw0rd!x', provider: 'local', emailVerified: true });
  const [a, b, c] = await Promise.all([mk('Ana Creator', 'ana@money.test'), mk('Ben Creator', 'ben@money.test'), mk('Cy NoStripe', 'cy@money.test')]);
  await PayoutAccount.create([
    { userId: a._id, stripeAccountId: 'acct_A', cardPayments: 'active', requirementsDue: false, checkedAt: new Date() },
    { userId: b._id, stripeAccountId: 'acct_B', cardPayments: 'active', requirementsDue: false, checkedAt: new Date() },
  ]);
  return { a: String(a._id), b: String(b._id), c: String(c._id) };
}

async function tips(c: Ctx): Promise<void> {
  const Tip = (await import('../../../models/Tip')).default;
  const Session = (await import('../../../models/Session')).default;
  const { updateSettings, moneyOf, creatorPage } = await import('../creatorMoney');
  const { startTip, tipsOf, refundTipOf } = await import('../tips');
  const { completeConnectCheckout } = await import('../../payments/stub/fakeConnect');
  const { alertQueue } = await import('../../alerts/alertPipeline');

  check(typeof (await updateSettings(c.c, { tips: { enabled: true } })) === 'string', 'tips need a connected Stripe account');
  const on = await updateSettings(c.a, { tips: { enabled: true, presets: [300, 500] } });
  check(typeof on !== 'string' && on.tips.enabled, 'creator turns tips on', on);
  const pid = (await moneyOf(c.a)).publicId;
  const page = await creatorPage(pid);
  check(page?.open === true && page.tips.presets.join() === '300,500' && page.name === 'Ana Creator', 'public page', page);

  for (const amount of ['500', 50, 999_999, 2.5]) check(!(await startTip(pid, { amount })).ok, `amount ${String(amount)} refused`);
  // A live studio session the tip comes from (its watch link): the alert goes to that session.
  const sid = new mongoose.Types.ObjectId();
  await Session.collection.insertOne({ _id: sid, shareToken: String(sid), userId: new mongoose.Types.ObjectId(c.a), name: 'Live', date: new Date(), startTime: '10:00', endTime: '11:00', timezone: 'UTC', status: 'active' });
  const token = await watchTokenFor(c.a, sid);
  const t1 = await startTip(pid, { amount: 700, name: 'Sam', message: 'great shit show', source: { watch: token }, fee: 0, currency: 'btc' });
  check(t1.ok, 'custom amount tip starts', t1);
  const row = await Tip.findOne({ userId: c.a }).sort({ createdAt: -1 });
  check(row?.amount === 700 && row.fee === 35 && row.currency === 'usd' && row.status === 'pending', 'stored amount, fee and currency from the server, not the request', row);
  check(Boolean(row?.message.includes('s***')) && !row?.message.includes('shit'), 'blocked words masked in the message', row?.message);
  check(String(row?.source?.sessionId) === String(sid), 'source session from the watch link');
  if (!t1.ok || !row) return;
  const cs = csOf(t1.url);
  check(row.checkoutSessionId === cs, 'row tied to its checkout');
  completeConnectCheckout(cs);
  await wait(800);
  const paid = await Tip.findById(row._id);
  check(paid?.status === 'paid' && Boolean(paid.paymentIntentId) && Boolean(paid.alertedAt), 'paid by the webhook, alert claimed', paid?.status);
  const snap = alertQueue().snapshot(String(sid));
  const tipsIn = (x: typeof snap) => [...new Map([x.playing?.event, ...x.waiting, ...x.recent].filter((e) => e && e.kind === 'tip' && e.source === 'cue').map((e) => [e?.id, e])).values()];
  const seen = tipsIn(snap);
  check(seen.length === 1 && seen[0]?.amount === 7 && seen[0]?.currency === 'USD' && seen[0]?.name === 'Sam', 'one tip alert in the live studio', snap);

  // Repeats, other accounts and bad signatures change nothing.
  const again = await hook('checkout.session.completed', { id: cs, payment_status: 'paid', payment_intent: paid?.paymentIntentId, metadata: { kind: 'cue-tip', tipId: String(row._id) } }, 'acct_A');
  check(again.body.outcome === 'ignored', 'a repeated completion is ignored', again.body);
  const other = await hook('charge.refunded', { id: 'ch_x', payment_intent: paid?.paymentIntentId, amount: 700, amount_refunded: 700, refunded: true }, 'acct_B');
  check(other.body.outcome === 'wrong-account' && (await Tip.findById(row._id))?.status === 'paid', "another creator's account cannot refund this tip", other.body);
  const forged = await hook('charge.refunded', { id: 'ch_y', payment_intent: paid?.paymentIntentId, amount: 700, amount_refunded: 700, refunded: true }, 'acct_A', { secret: 'whsec_wrong' });
  check(forged.code === 400 && (await Tip.findById(row._id))?.status === 'paid', 'a forged signature is refused');
  const s2 = alertQueue().snapshot(String(sid));
  check(tipsIn(s2).length === 1, 'still one alert');

  const list = await tipsOf(c.a);
  check(list.tips.length === 1 && list.totals.usd?.all.gross === 700 && list.totals.usd.all.net === 665, 'creator sees the tip and totals', list.totals);
  check((await refundTipOf(c.b, String(row._id))).ok === false, 'another creator cannot refund it');
  const ref = await refundTipOf(c.a, String(row._id));
  await wait(600);
  check(ref.ok && (await Tip.findById(row._id))?.status === 'refunded', 'creator refunds through Stripe', ref);
  check((await tipsOf(c.a)).totals.usd === undefined, 'a refunded tip leaves the totals');
}

async function watchTokenFor(userId: string, sessionId: mongoose.Types.ObjectId): Promise<string> {
  const Webinar = (await import('../../../models/Webinar')).default;
  const Registrant = (await import('../../../models/Registrant')).default;
  const { newNonce, watchToken, hashWatchToken } = await import('../../../utils/watchToken');
  const { watchSecret } = await import('../../../config/secrets');
  const w = await Webinar.create({ userId, sessionId });
  const nonce = newNonce();
  const token = watchToken(watchSecret(), nonce);
  await Registrant.create({ webinarId: w._id, sessionId, userId, email: `viewer-${nonce.slice(0, 6)}@money.test`, name: 'Viewer', consentAt: new Date(), consentText: 'x', nonce, tokenHash: hashWatchToken(token) });
  return token;
}

async function joinAndPay(pid: string, tierId: string, email: string): Promise<string> {
  const { startJoin } = await import('../memberships');
  const { completeConnectCheckout } = await import('../../payments/stub/fakeConnect');
  const j = await startJoin(pid, { tierId, email, name: email.split('@')[0], price: 1 });
  if (!j.ok) throw new Error(`join failed: ${j.message}`);
  completeConnectCheckout(csOf(j.url));
  await wait(900);
  return j.key;
}

async function memberships(c: Ctx): Promise<void> {
  const Membership = (await import('../../../models/Membership')).default;
  const Session = (await import('../../../models/Session')).default;
  const Webinar = (await import('../../../models/Webinar')).default;
  const { createTier, updateTier, startJoin } = await import('../memberships');
  const { updateSettings, moneyOf } = await import('../creatorMoney');
  const { memberView, memberWatch, setCancel } = await import('../memberPortal');
  const { register } = await import('../../webinarService');
  const { openByToken } = await import('../../webinarWatch');
  const { endPeriod } = await import('../../payments/stub/fakeConnect');
  const { postChat } = await import('../../audience/attendees');

  const tier = await createTier(c.a, { name: 'Backstage', price: 500, currency: 'usd', perks: 'Members-only replays' });
  const bTier = await createTier(c.b, { name: 'Other', price: 300, currency: 'usd', perks: '' });
  if (typeof tier === 'string' || typeof bTier === 'string') { check(false, 'tiers', [tier, bTier]); return; }
  await updateSettings(c.a, { members: { enabled: true } });
  const pid = (await moneyOf(c.a)).publicId;
  check(!(await startJoin(pid, { tierId: bTier.id, email: 'x@fan.test' })).ok, "another creator's tier cannot be joined here");
  check(!(await startJoin(pid, { tierId: tier.id, email: 'not-an-email' })).ok, 'bad email refused');

  const key = await joinAndPay(pid, tier.id, 'fan@fan.test');
  const m = await Membership.findOne({ email: 'fan@fan.test' });
  check(m?.status === 'active' && m.amount === 500 && Boolean(m.subscriptionId) && (m.currentPeriodEnd?.getTime() ?? 0) > Date.now() + 20 * 86_400_000, 'active at the stored price', m?.status);
  check(mails('fan@fan.test', 'member_welcome') === 1, 'one welcome email with the member page');
  check(typeof (await updateTier(c.a, tier.id, { price: 900 })) === 'string', 'a tier with members keeps its price');

  // Members-only show.
  const sid = new mongoose.Types.ObjectId();
  await Session.collection.insertOne({ _id: sid, shareToken: String(sid), userId: new mongoose.Types.ObjectId(c.a), name: 'Members show', date: new Date(Date.now() + 86_400_000), startTime: '10:00', endTime: '11:00', timezone: 'UTC', status: 'scheduled' });
  const w = await Webinar.create({ userId: c.a, sessionId: sid, members: { only: true, tierIds: [tier.id] } });
  const reg = await register(w.publicId, { name: 'Sneaky', email: 'sneaky@x.test', consent: true, answers: {} });
  check(reg.kind === 'refused' && reg.status === 403, 'members-only refuses ordinary registration', reg);
  check(!(await memberWatch('A'.repeat(32), w.publicId)).ok, 'a made-up key opens nothing');
  const view = await memberView(key);
  check(view?.access === true && view.shows.some((s) => s.publicId === w.publicId) && view.canCancel, 'member page lists the show', view);
  const watch = await memberWatch(key, w.publicId);
  const token = watch.ok ? watch.value.split('/').pop() ?? '' : '';
  const opened = await openByToken(token);
  check(watch.ok && opened !== null, 'the member opens the members-only show', watch);
  const posted = opened ? await postChat(opened.r, 'hello') : null;
  check(posted?.ok === true && posted.line.badge === 'Backstage', 'member badge on their chat line', posted);

  // Wrong account and stale events change nothing.
  const wrong = await hook('customer.subscription.updated', { id: m?.subscriptionId, object: 'subscription', status: 'canceled', items: { data: [] } }, 'acct_B');
  check(wrong.body.outcome === 'wrong-account' && (await Membership.findById(m?._id))?.status === 'active', 'another account cannot end a membership', wrong.body);
  const stale = await hook('customer.subscription.updated', { id: m?.subscriptionId, object: 'subscription', status: 'canceled', items: { data: [] } }, 'acct_A', { created: 1 });
  check(stale.body.outcome === 'ignored' && (await Membership.findById(m?._id))?.status === 'active', 'an older event is ignored', stale.body);

  // One-click cancel: access stays to the period end, one email, then it ends.
  const cancelled = await setCancel(key, true);
  await wait(700);
  check(cancelled.ok && cancelled.value.ending && cancelled.value.access, 'cancel keeps access to the period end', cancelled);
  check(mails('fan@fan.test', 'member_cancel_scheduled') === 1, 'one cancel email (the webhook after the click sends none)');
  check((await openByToken(token)) !== null, 'still opens before the period end');
  endPeriod('fan@fan.test');
  await wait(800);
  check((await Membership.findById(m?._id))?.status === 'canceled', 'ended at the period end');
  check((await openByToken(token)) === null, 'the members-only show no longer opens');
  check(mails('fan@fan.test', 'member_ended') === 1, 'one ended email');
  check((await memberView(key))?.access === false, 'member page says access ended');
}

async function reminders(c: Ctx): Promise<void> {
  const { moneyOf } = await import('../creatorMoney');
  const { tiersOf } = await import('../memberships');
  const { memberReminderPass } = await import('../memberReminders');
  const { renewMemberIn } = await import('../../payments/stub/fakeConnect');
  const { setCancel } = await import('../memberPortal');
  const pid = (await moneyOf(c.a)).publicId;
  const tierId = (await tiersOf(c.a))[0].id;
  await joinAndPay(pid, tierId, 'remind@fan.test');
  const k2 = await joinAndPay(pid, tierId, 'leaving@fan.test');
  renewMemberIn('remind@fan.test', 2);
  renewMemberIn('leaving@fan.test', 2);
  await wait(700);
  await setCancel(k2, true);
  const first = await memberReminderPass();
  const second = await memberReminderPass();
  check(mails('remind@fan.test', 'member_renewal_reminder') === 1 && first.sent === 1 && second.sent === 0, 'one renewal reminder per period', [first, second]);
  check(mails('leaving@fan.test', 'member_renewal_reminder') === 0, 'no reminder for a membership set to end');
}

async function deletion(c: Ctx): Promise<void> {
  const Membership = (await import('../../../models/Membership')).default;
  const CreatorMoney = (await import('../../../models/CreatorMoney')).default;
  const { forgetMoneyOf } = await import('../privacy');
  const live = await Membership.countDocuments({ userId: c.a, status: 'active' });
  await forgetMoneyOf(c.a);
  await wait(800);
  check(live >= 1 && (await Membership.countDocuments({ userId: c.a })) === 0 && !(await CreatorMoney.exists({ userId: c.a })), 'creator deletion ends and removes memberships', live);
  check(mails('remind@fan.test', 'member_ended') === 1, 'members are told it ended');
}

/** Security review 2026-12-11: joining with someone else's address never gets their registration or watch link. */
async function sameEmail(c: Ctx): Promise<void> {
  const Registrant = (await import('../../../models/Registrant')).default;
  const Webinar = (await import('../../../models/Webinar')).default;
  const Session = (await import('../../../models/Session')).default;
  const { moneyOf } = await import('../creatorMoney');
  const { tiersOf } = await import('../memberships');
  const { memberWatch } = await import('../memberPortal');
  const { newNonce, watchToken, hashWatchToken } = await import('../../../utils/watchToken');
  const { watchSecret } = await import('../../../config/secrets');
  const pid = (await moneyOf(c.a)).publicId;
  const tierId = (await tiersOf(c.a))[0].id;
  const sid = new mongoose.Types.ObjectId();
  await Session.collection.insertOne({ _id: sid, shareToken: String(sid), userId: new mongoose.Types.ObjectId(c.a), name: 'Second show', date: new Date(Date.now() + 86_400_000), startTime: '10:00', endTime: '11:00', timezone: 'UTC', status: 'scheduled' });
  const w = await Webinar.create({ userId: c.a, sessionId: sid, members: { only: true, tierIds: [] } });
  // The victim's own row from before (registered when the show was open), and their own membership's row.
  const nonce = newNonce();
  const old = await Registrant.create({ webinarId: w._id, sessionId: sid, userId: c.a, email: 'victim@fan.test', name: 'Victim', consentAt: new Date(), consentText: 'x', nonce, tokenHash: hashWatchToken(watchToken(watchSecret(), nonce)) });
  const victimKey = await joinAndPay(pid, tierId, 'victim@fan.test');
  const attackerKey = await joinAndPay(pid, tierId, 'victim@fan.test');
  const v = await memberWatch(victimKey, w.publicId);
  const a = await memberWatch(attackerKey, w.publicId);
  const tokenOfOld = watchToken(watchSecret(), nonce);
  check(v.ok && a.ok && v.value !== a.value && !v.value.endsWith(tokenOfOld) && !a.value.endsWith(tokenOfOld), 'each membership gets its own watch link, never an existing row by email', [v, a]);
  check(!(await Registrant.findById(old._id))?.memberId, "the earlier registrant's row is never changed");
  const again = await memberWatch(attackerKey, w.publicId);
  check(again.ok && a.ok && again.value === a.value, 'the same membership gets its own link again');
}

/** Security review 2026-12-11: money with no row behind it is undone (open checkouts at deletion, and the webhook backstop). */
async function backstop(c: Ctx): Promise<void> {
  const Membership = (await import('../../../models/Membership')).default;
  const Tip = (await import('../../../models/Tip')).default;
  const { updateSettings, moneyOf } = await import('../creatorMoney');
  const { createTier, startJoin } = await import('../memberships');
  const { startTip } = await import('../tips');
  const { forgetMoneyOf } = await import('../privacy');
  const { completeConnectCheckout, stubCheckoutStatus, stubRefunds, stubSubscriptionStatus } = await import('../../payments/stub/fakeConnect');
  await updateSettings(c.b, { tips: { enabled: true }, members: { enabled: true } });
  const pid = (await moneyOf(c.b)).publicId;
  const tiers = await createTier(c.b, { name: 'B tier', price: 400, currency: 'usd', perks: '' });
  if (typeof tiers === 'string') { check(false, 'B tier', tiers); return; }
  // Open checkouts are closed when the creator leaves.
  const j = await startJoin(pid, { tierId: tiers.id, email: 'late@fan.test' });
  const t = await startTip(pid, { amount: 500 });
  // A third checkout already completed with its row lost: deletion undoes it too.
  const j2 = await startJoin(pid, { tierId: tiers.id, email: 'done@fan.test' });
  if (!j.ok || !t.ok || !j2.ok) { check(false, 'B checkouts', [j, t, j2]); return; }
  completeConnectCheckout(csOf(j2.url));
  await Membership.deleteOne({ email: 'done@fan.test' });
  await wait(700);
  check(stubSubscriptionStatus('done@fan.test') === 'canceled', 'webhook backstop: a completed join with no membership row is ended at once');
  const t2 = await startTip(pid, { amount: 600 });
  const before = stubRefunds.length;
  if (t2.ok) {
    await Tip.deleteOne({ checkoutSessionId: csOf(t2.url) });
    completeConnectCheckout(csOf(t2.url));
    await wait(700);
  }
  check(t2.ok && stubRefunds.length === before + 1, 'webhook backstop: a paid tip with no row is refunded');
  await forgetMoneyOf(c.b);
  check(stubCheckoutStatus(csOf(j.url)) === 'expired' && stubCheckoutStatus(csOf(t.url)) === 'expired', 'open join and tip checkouts are expired at Stripe before the rows go');
  check(completeConnectCheckout(csOf(j.url)) === null, 'an expired join can no longer be paid');
  await wait(600);
}

main().catch((e: unknown) => {
  process.stdout.write(`CRASH ${(e as Error).stack ?? String(e)}\n`);
  void closeCheckDb().finally(() => process.exit(1));
});
