/**
 * Paid webinar tickets and replays against a real local Mongo, with Stripe
 * faked (no network, no money): the watch link is issued only after payment
 * (webhook or the buyer's landing page, whichever comes first, one email),
 * the Connect webhook is signed and idempotent, an event from another
 * creator's account never touches a ticket, refunds and chargebacks end
 * access and free the seat, another host cannot refund your buyers, only
 * paying people get the event emails, paid replays sell after the show
 * without taking seats, and with selling not set up nothing is on sale.
 *
 *   run:   npx tsx src/services/payments/__checks__/tickets-db.check.ts
 *   needs: a local mongod on :27017 (its own throwaway database, dropped at
 *          the end) and a throwaway redis-server at REDIS_HOST/REDIS_PORT.
 *          EMAIL_MODE is forced to outbox into a temporary folder.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import dotenv from 'dotenv';
const OUTBOX = fs.mkdtempSync(path.join(os.tmpdir(), 'cue-tickets-outbox-'));
process.env.EMAIL_MODE = 'outbox';
process.env.EMAIL_OUTBOX_DIR = OUTBOX;
dotenv.config();
import mongoose from 'mongoose';
import type { Request, Response } from 'express';
import type { FetchLike } from '../../billing/stripeApi';
import { signedHeader } from '../../../utils/billing/stripeSignature';

const DB = `mongodb://localhost:27017/opus-tickets-check-${process.pid}`;
const SECRET = 'whsec_test_tickets';

let failed = 0;
let passed = 0;
function check(ok: boolean, name: string, detail?: unknown): void {
  if (ok) { passed++; return; }
  failed++;
  process.stdout.write(`FAIL ${name}${detail === undefined ? '' : ` ${JSON.stringify(detail)}`}\n`);
}

interface StripeCall { method: string; path: string; account?: string; body: URLSearchParams }
const stripeCalls: StripeCall[] = [];
const checkouts = new Map<string, { status: string; payment_status: string; payment_intent?: string }>();
const checkoutEmail = new Map<string, string>();
let seq = 0;
const fakeStripe: FetchLike = async (url, init) => {
  const u = new URL(url);
  if (u.host !== 'api.stripe.com') throw new Error(`unexpected host ${u.host}`);
  const body = new URLSearchParams(init.body ?? '');
  stripeCalls.push({ method: init.method, path: u.pathname, account: init.headers['Stripe-Account'], body });
  const ok = (b: unknown) => ({ ok: true, status: 200, json: async () => b });
  if (init.method === 'POST' && u.pathname === '/v1/checkout/sessions') {
    const id = `cs_test_${String(++seq).padStart(12, '0')}`;
    checkouts.set(id, { status: 'open', payment_status: 'unpaid' });
    checkoutEmail.set(id, body.get('customer_email') ?? '');
    return ok({ id, url: `https://checkout.stripe.com/c/pay/${id}` });
  }
  if (init.method === 'GET' && u.pathname.startsWith('/v1/checkout/sessions/')) {
    const id = u.pathname.split('/').pop() ?? '';
    return ok({ id, ...checkouts.get(id) });
  }
  if (init.method === 'POST' && u.pathname.endsWith('/expire')) {
    const id = u.pathname.split('/')[4] ?? '';
    const cs = checkouts.get(id);
    if (!cs || cs.status !== 'open') return { ok: false, status: 400, json: async () => ({ error: { message: 'Only open sessions can be expired.' } }) };
    cs.status = 'expired';
    return ok({ id, status: 'expired' });
  }
  if (init.method === 'POST' && u.pathname === '/v1/refunds') return ok({ id: `re_${++seq}`, status: 'succeeded' });
  if (u.pathname.startsWith('/v2/core/accounts/')) return ok({ configuration: { merchant: { capabilities: { card_payments: { status: 'active' } } } }, requirements: { entries: [] } });
  return { ok: false, status: 404, json: async () => ({ error: { message: 'not faked' } }) };
};

interface Res { code: number; body: Record<string, unknown> }
function fakeRes(): { res: Response; out: Res } {
  const out: Res = { code: 200, body: {} };
  const res = {
    status(c: number) { out.code = c; return res; },
    json(b: Record<string, unknown>) { out.body = b; return res; },
    setHeader() { return res; }, end() { return res; }, send() { return res; }, redirect() { return res; },
  };
  return { res: res as unknown as Response, out };
}
const req = (o: { params?: Record<string, string>; body?: unknown; user?: string; headers?: Record<string, string> }): Request =>
  ({ params: o.params ?? {}, body: o.body, query: {}, headers: o.headers ?? {}, user: o.user ? { userId: o.user } : undefined }) as unknown as Request;

const mails = (to: string): number => fs.readdirSync(OUTBOX).filter((f) => f.endsWith('.json')).map((f) => JSON.parse(fs.readFileSync(path.join(OUTBOX, f), 'utf8')) as { to: string }).filter((m) => m.to === to).length;

async function main(): Promise<void> {
  await mongoose.connect(DB);
  await mongoose.connection.dropDatabase();
  const { paymentsConfigFrom, setPaymentsConfigForChecks } = await import('../../../config/payments');
  const { setStripeFetchForChecks } = await import('../payoutAccounts');
  const on = paymentsConfigFrom({ secretKey: 'sk_test_fake', webhookSecret: SECRET, feePercent: 5, apiVersion: '2026-11-18.endive' });
  setPaymentsConfigForChecks(on);
  setStripeFetchForChecks(fakeStripe);
  const ctx = await setup();
  try {
    await liveTickets(ctx);
    await replacedAndRaced(ctx);
    await replayTickets(ctx);
    await hostSettings(ctx);
    setPaymentsConfigForChecks(paymentsConfigFrom({ ...on, secretKey: '' }));
    await notSetUp(ctx);
  } finally {
    // Index builds run in the background and would re-create the database after the drop: let them finish first.
    await Promise.all(mongoose.modelNames().map((n) => mongoose.model(n).init().catch(() => undefined)));
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
    fs.rmSync(OUTBOX, { recursive: true, force: true });
  }
  process.stdout.write(`${failed ? 'FAILED' : 'ALL PASS'}: ${passed} passed, ${failed} failed\n`);
  process.exit(failed ? 1 : 0);
}

type Ctx = Awaited<ReturnType<typeof setup>>;

async function setup() {
  const Session = (await import('../../../models/Session')).default;
  const Webinar = (await import('../../../models/Webinar')).default;
  const PayoutAccount = (await import('../../../models/PayoutAccount')).default;
  await Promise.all([Webinar.init(), (await import('../../../models/Registrant')).default.init(), PayoutAccount.init(), (await import('../../../models/BillingEvent')).BillingEvent.init()]);
  const hostA = new mongoose.Types.ObjectId();
  const hostB = new mongoose.Types.ObjectId();
  const hostC = new mongoose.Types.ObjectId();
  await PayoutAccount.create([
    { userId: hostA, stripeAccountId: 'acct_A', cardPayments: 'active', requirementsDue: false, checkedAt: new Date() },
    { userId: hostB, stripeAccountId: 'acct_B', cardPayments: 'active', requirementsDue: false, checkedAt: new Date() },
  ]);
  const future = new Date(Date.now() + 7 * 86400000);
  const past = new Date(Date.now() - 3 * 86400000);
  const sess = async (userId: mongoose.Types.ObjectId, date: Date, status: string, name: string) => {
    const _id = new mongoose.Types.ObjectId();
    await Session.collection.insertOne({ _id, shareToken: String(_id), userId, name, date, startTime: '10:00', endTime: '11:00', timezone: 'UTC', status, ...(status === 'ended' ? { endedAt: new Date(date.getTime() + 11 * 3600000) } : {}) });
    return _id;
  };
  const sA = await sess(hostA, future, 'scheduled', 'Live class');
  const sB = await sess(hostB, future, 'scheduled', 'Other class');
  const sR = await sess(hostA, past, 'ended', 'Masterclass');
  const tickets = { enabled: true, price: 2000, currency: 'usd', refundPolicy: 'until-start', replaySales: false };
  const wA = await Webinar.create({ userId: hostA, sessionId: sA, capacity: 2, tickets });
  const wB = await Webinar.create({ userId: hostB, sessionId: sB, tickets });
  const wR = await Webinar.create({ userId: hostA, sessionId: sR, capacity: 1, registered: 1, tickets: { ...tickets, replaySales: true } });
  return { hostA, hostB, hostC, sA, sB, sR, wA, wB, wR };
}

function signed(event: Record<string, unknown>): Request {
  const raw = Buffer.from(JSON.stringify(event));
  return req({ body: raw, headers: { 'stripe-signature': signedHeader(raw, SECRET, Math.floor(Date.now() / 1000)) } });
}
let evt = 0;
const event = (type: string, object: Record<string, unknown>, account?: string) => ({ id: `evt_test_${++evt}`, object: 'event', type, created: Math.floor(Date.now() / 1000), ...(account ? { account } : {}), data: { object } });

async function hook(e: Record<string, unknown>): Promise<Res> {
  const { connectWebhook } = await import('../../../controllers/paymentsController');
  const { res, out } = fakeRes();
  await connectWebhook(signed(e), res);
  return out;
}

async function buy(publicId: string, email: string, checkoutKey?: string) {
  const { register } = await import('../../webinarService');
  return register(publicId, { name: email.split('@')[0], email, consent: true, answers: {}, timezone: 'UTC', ...(checkoutKey ? { checkoutKey } : {}) });
}

async function liveTickets(c: Ctx): Promise<void> {
  const Registrant = (await import('../../../models/Registrant')).default;
  const Webinar = (await import('../../../models/Webinar')).default;
  const { publicPage, tokenOf } = await import('../../webinarService');
  const { openByToken } = await import('../../webinarWatch');
  const { checkoutState } = await import('../ticketSales');
  const { postRefund } = await import('../../../controllers/paymentsController');
  const { ACCESS_FILTER } = await import('../../../utils/payments/ticketRules');

  const page = await publicPage(c.wA.publicId);
  check(page?.ticket?.onSale === true && page.ticket.priceText === '$20.00' && page.ticket.mode === 'live', 'public page offers the ticket', page?.ticket);

  // Buying: a checkout, no watch link, a held seat.
  const r1 = await buy(c.wA.publicId, 'ana@buyer.test');
  check(r1.kind === 'checkout' && !('watchLink' in r1), 'paid registration answers with a checkout only', r1);
  const co = stripeCalls[stripeCalls.length - 1];
  check(co.account === 'acct_A' && co.body.get('payment_intent_data[application_fee_amount]') === '100', "checkout on the host's account with the 5% fee", { account: co.account });
  let ana = await Registrant.findOne({ email: 'ana@buyer.test' });
  check(ana?.payment?.status === 'pending' && (await Webinar.findById(c.wA._id))?.registered === 1, 'pending row holds a seat');
  check((await openByToken(tokenOf(ana!))) === null, 'watch link does not open before payment');
  check(mails('ana@buyer.test') === 0, 'no email before payment');
  // Security review: someone else typing Ana's address never gets her checkout or her watch link.
  const cs1 = ana!.payment!.checkoutSessionId;
  const url1 = r1.kind === 'checkout' ? r1.url : '';
  const k1 = r1.kind === 'checkout' ? r1.key : '';
  const creates = () => stripeCalls.filter((x) => x.path === '/v1/checkout/sessions' && x.method === 'POST').length;
  const made = creates();
  // Security review 2: an email alone never cancels or replaces an open payment; the address gets a resume email, rate-limited.
  const other = await buy(c.wA.publicId, 'ana@buyer.test');
  const other2 = await buy(c.wA.publicId, 'ana@buyer.test', 'y'.repeat(32));
  check(other.kind === 'again' && other2.kind === 'again' && !JSON.stringify([other, other2]).includes(cs1), 'another browser (no key or a wrong key) is told to check email', [other, other2]);
  check(creates() === made && checkouts.get(cs1)?.status === 'open' && !stripeCalls.some((x) => x.path.endsWith('/expire')) && (await Registrant.findById(ana!._id))?.payment?.checkoutSessionId === cs1, "Ana's open checkout is untouched");
  const resume = fs.readdirSync(OUTBOX).filter((f) => f.endsWith('.json')).map((f) => JSON.parse(fs.readFileSync(path.join(OUTBOX, f), 'utf8')) as { to: string; kind?: string; html?: string }).filter((m) => m.to === 'ana@buyer.test');
  const resumeText = `${resume[0]?.html ?? ''}`;
  check(resume.length === 1 && resumeText.includes(url1) && resume[0].kind === 'webinar_ticket_resume', 'one resume email with her checkout link (the second within 10 minutes is not sent)', { n: resume.length, kind: resume[0]?.kind, has: resumeText.includes(url1), keys: Object.keys(resume[0] ?? {}) });
  // The same tab, with its key, resumes its own checkout.
  const same = await buy(c.wA.publicId, 'ana@buyer.test', k1);
  check(same.kind === 'checkout' && same.url === url1 && same.key === k1 && creates() === made, 'the paying tab resumes its open checkout', same);
  // Near its end, the same tab gets a fresh checkout and the old one is expired at Stripe.
  await Registrant.updateOne({ _id: ana!._id }, { $set: { 'payment.expiresAt': new Date(Date.now() + 60_000) } });
  const fresh = await buy(c.wA.publicId, 'ana@buyer.test', k1);
  check(fresh.kind === 'checkout' && fresh.url !== url1 && creates() === made + 1, 'near expiry: a fresh checkout', fresh);
  check(stripeCalls.some((x) => x.path === `/v1/checkout/sessions/${cs1}/expire` && x.account === 'acct_A') && checkouts.get(cs1)?.status === 'expired', 'the replaced checkout is expired at Stripe');
  ana = await Registrant.findById(ana!._id);
  check(ana?.payment?.checkoutSessionId !== cs1 && (ana?.payment?.priorCheckoutIds ?? []).includes(cs1) && (await Webinar.findById(c.wA._id))?.registered === 1, 'row moved to the new checkout, old id kept, still one seat');
  check((await checkoutState(c.wA.publicId, cs1, k1)).status === 'unknown', 'the old checkout id shows nothing any more');
  // A completion that still lands on the replaced checkout is refunded: never charged without a ticket.
  const strayEvt = await hook(event('checkout.session.completed', { id: cs1, payment_status: 'paid', payment_intent: 'pi_stray', metadata: { registrantId: String(ana!._id), kind: 'cue-ticket' } }, 'acct_A'));
  const strayRefund = stripeCalls[stripeCalls.length - 1];
  check(strayEvt.body.outcome === 'applied' && strayRefund.path === '/v1/refunds' && strayRefund.body.get('payment_intent') === 'pi_stray' && strayRefund.account === 'acct_A', 'payment on the replaced checkout refunded', strayEvt.body);
  check((await Registrant.findById(ana!._id))?.payment?.status === 'pending' && mails('ana@buyer.test') === 1, 'the stray payment opened nothing');
  const strayExp = await hook(event('checkout.session.expired', { id: cs1, metadata: { registrantId: String(ana!._id), kind: 'cue-ticket' } }, 'acct_A'));
  check(strayExp.body.outcome === 'ignored' && (await Registrant.findById(ana!._id))?.payment?.status === 'pending', "the old checkout's expiry does not expire the new one", strayExp.body);

  // The webhook pays it, once.
  const csAna = ana!.payment!.checkoutSessionId;
  const paidEvt = event('checkout.session.completed', { id: csAna, payment_status: 'paid', payment_intent: 'pi_ana', metadata: { registrantId: String(ana!._id), kind: 'cue-ticket' } }, 'acct_A');
  const h1 = await hook(paidEvt);
  check(h1.body.outcome === 'applied', 'webhook applies the payment', h1);
  ana = await Registrant.findById(ana!._id);
  check(ana?.payment?.status === 'paid' && ana.payment.paymentIntentId === 'pi_ana', 'row paid with its payment intent');
  check((await openByToken(tokenOf(ana!))) !== null, 'watch link opens after payment');
  check(mails('ana@buyer.test') === 2, 'one confirmation with the watch link (after the resume email)', mails('ana@buyer.test'));
  const h2 = await hook(paidEvt);
  check(h2.body.outcome === 'duplicate' && mails('ana@buyer.test') === 2, 'the same event again is a duplicate, no second email', h2.body);
  const bad = fakeRes();
  const { connectWebhook } = await import('../../../controllers/paymentsController');
  await connectWebhook(req({ body: Buffer.from(JSON.stringify(event('charge.refunded', { payment_intent: 'pi_ana', amount: 2000, amount_refunded: 2000 }, 'acct_A'))), headers: { 'stripe-signature': 't=1,v1=00' } }), bad.res);
  check(bad.out.code === 400 && (await Registrant.findById(ana!._id))?.payment?.status === 'paid', 'unsigned refund refused, nothing changed');

  // Another creator's account cannot touch this ticket; nor can a platform event.
  // Security review: an event must name the same payment intent as the row.
  const mismatch = await hook(event('charge.refunded', { payment_intent: 'pi_other', amount: 2000, amount_refunded: 2000, refunded: true, metadata: { registrantId: String(ana!._id) } }, 'acct_A'));
  const mismatch2 = await hook(event('charge.dispute.created', { payment_intent: 'pi_other', metadata: { registrantId: String(ana!._id) } }, 'acct_A'));
  check(mismatch.body.outcome === 'ignored' && mismatch2.body.outcome === 'ignored' && (await Registrant.findById(ana!._id))?.payment?.status === 'paid', 'events with another payment intent are ignored', [mismatch.body, mismatch2.body]);
  const cross = await hook(event('charge.refunded', { payment_intent: 'pi_ana', amount: 2000, amount_refunded: 2000, refunded: true }, 'acct_B'));
  check(cross.body.outcome === 'wrong-account' && (await Registrant.findById(ana!._id))?.payment?.status === 'paid', "acct_B's refund event cannot end acct_A's ticket", cross.body);
  const plat = await hook(event('charge.refunded', { payment_intent: 'pi_ana', amount: 2000, amount_refunded: 2000, refunded: true }));
  check(plat.body.outcome === 'ignored' && (await Registrant.findById(ana!._id))?.payment?.status === 'paid', 'a platform event never touches tickets');
  const forged = await hook(event('checkout.session.completed', { id: 'cs_test_forged000000', payment_status: 'paid', metadata: { registrantId: String(ana!._id), kind: 'cue-ticket' } }, 'acct_A'));
  check(forged.body.outcome === 'ignored', 'a registrant id with a different checkout is not trusted', forged.body);

  // Capacity, expiry, and the landing page fulfilling before the webhook.
  const r2 = await buy(c.wA.publicId, 'ben@buyer.test');
  const r3 = await buy(c.wA.publicId, 'cy@buyer.test');
  check(r2.kind === 'checkout' && r3.kind === 'refused' && r3.status === 409, 'a third buyer waits: seats held by pending checkouts', r3);
  const ben = await Registrant.findOne({ email: 'ben@buyer.test' });
  const exp = await hook(event('checkout.session.expired', { id: ben!.payment!.checkoutSessionId, metadata: { registrantId: String(ben!._id), kind: 'cue-ticket' } }, 'acct_A'));
  check(exp.body.outcome === 'applied' && (await Webinar.findById(c.wA._id))?.registered === 1, 'expired checkout frees the seat', exp.body);
  const r3b = await buy(c.wA.publicId, 'cy@buyer.test');
  check(r3b.kind === 'checkout', 'the freed seat can be bought', r3b);
  const cy = await Registrant.findOne({ email: 'cy@buyer.test' });
  const csCy = cy!.payment!.checkoutSessionId;
  const kCy = r3b.kind === 'checkout' ? r3b.key : '';
  check((await checkoutState(c.wA.publicId, csCy, kCy)).status === 'pending', 'landing page: still pending');
  checkouts.set(csCy, { status: 'complete', payment_status: 'paid', payment_intent: 'pi_cy' });
  const noKey = await checkoutState(c.wA.publicId, csCy, undefined);
  const wrongKey = await checkoutState(c.wA.publicId, csCy, 'x'.repeat(32));
  check(noKey.status === 'unknown' && !noKey.watchUrl && wrongKey.status === 'unknown' && !wrongKey.watchUrl, 'the checkout id alone (browser history) gives no watch link', [noKey, wrongKey]);
  const land = await checkoutState(c.wA.publicId, csCy, kCy);
  check(land.status === 'paid' && typeof land.watchUrl === 'string', "the paying tab's key reads Stripe and issues the link", land);
  check((await checkoutState(c.wB.publicId, csCy, kCy)).status === 'unknown', "another page's checkout id is unknown");
  const late = await hook(event('checkout.session.completed', { id: csCy, payment_status: 'paid', payment_intent: 'pi_cy', metadata: { registrantId: String(cy!._id), kind: 'cue-ticket' } }, 'acct_A'));
  check(late.body.outcome === 'ignored' && mails('cy@buyer.test') === 1, 'the late webhook sends no second email', { o: late.body.outcome, m: mails('cy@buyer.test') });

  // Only people with access get event emails.
  const { sendDueWebinarEmails } = await import('../../webinarReminders');
  const { slotOf } = await import('../../webinarService');
  const SessionModel = (await import('../../../models/Session')).default;
  const slot = slotOf((await SessionModel.findById(c.sA))!);
  await sendDueWebinarEmails(slot.start - 23 * 3600000);
  check(mails('ana@buyer.test') === 3 && mails('cy@buyer.test') === 2 && mails('ben@buyer.test') === 0, 'the day-before reminder goes to paid buyers only', [mails('ana@buyer.test'), mails('cy@buyer.test'), mails('ben@buyer.test')]);
  check(await Registrant.countDocuments({ webinarId: c.wA._id, ...ACCESS_FILTER }) === 2, 'access filter counts the two paid rows');

  // Refunds: another host cannot; the host can; access ends; the webhook after is a no-op.
  const stranger = fakeRes();
  await postRefund(req({ params: { sessionId: String(c.sA), id: String(ana!._id) }, user: String(c.hostB) }), stranger.res);
  const strangerOwn = fakeRes();
  await postRefund(req({ params: { sessionId: String(c.sB), id: String(ana!._id) }, user: String(c.hostB) }), strangerOwn.res);
  check(stranger.out.code === 404 && strangerOwn.out.code === 404 && (await Registrant.findById(ana!._id))?.payment?.status === 'paid', "host B cannot refund host A's buyer (either path)");
  const own = fakeRes();
  await postRefund(req({ params: { sessionId: String(c.sA), id: String(ana!._id) }, user: String(c.hostA) }), own.res);
  const refundCall = stripeCalls[stripeCalls.length - 1];
  check(own.out.code === 200 && refundCall.path === '/v1/refunds' && refundCall.account === 'acct_A' && refundCall.body.get('refund_application_fee') === 'true', 'host refunds on their account, fee returned', own.out);
  ana = await Registrant.findById(ana!._id);
  check(ana?.payment?.status === 'refunded' && (await openByToken(tokenOf(ana!))) === null, 'refund ends access at once');
  check((await Webinar.findById(c.wA._id))?.registered === 1, 'refund frees the seat');
  const after = await hook(event('charge.refunded', { payment_intent: 'pi_ana', amount: 2000, amount_refunded: 2000, refunded: true }, 'acct_A'));
  check(after.body.outcome === 'ignored', "Stripe's refund event after the host's refund changes nothing", after.body);

  // Chargebacks.
  await hook(event('charge.dispute.created', { payment_intent: 'pi_cy' }, 'acct_A'));
  const cyRow = await Registrant.findById(cy!._id);
  check(cyRow?.payment?.status === 'disputed' && (await openByToken(tokenOf(cyRow))) === null, 'a chargeback ends access');
  await hook(event('charge.dispute.closed', { payment_intent: 'pi_cy', status: 'won' }, 'acct_A'));
  check((await Registrant.findById(cy!._id))?.payment?.status === 'paid' && mails('cy@buyer.test') === 2, 'dispute won restores access without another email');
}

async function replacedAndRaced(c: Ctx): Promise<void> {
  const Registrant = (await import('../../../models/Registrant')).default;
  // Trying again after the earlier checkout was in fact paid: the payment counts, nothing new is opened.
  const g = await buy(c.wB.publicId, 'gus@buyer.test');
  const gus = await Registrant.findOne({ email: 'gus@buyer.test' });
  checkouts.set(gus!.payment!.checkoutSessionId, { status: 'complete', payment_status: 'paid', payment_intent: 'pi_gus' });
  await Registrant.updateOne({ _id: gus!._id }, { $set: { 'payment.expiresAt': new Date(Date.now() + 60_000) } });
  const opened = stripeCalls.filter((x) => x.path === '/v1/checkout/sessions' && x.method === 'POST').length;
  const g2 = await buy(c.wB.publicId, 'gus@buyer.test');
  const gusNow = await Registrant.findById(gus!._id);
  check(g.kind === 'checkout' && g2.kind === 'again' && gusNow?.payment?.status === 'paid' && gusNow.payment.paymentIntentId === 'pi_gus', 'a completed earlier checkout is applied, not replaced', { g2, s: gusNow?.payment?.status });
  check(stripeCalls.filter((x) => x.path === '/v1/checkout/sessions' && x.method === 'POST').length === opened && mails('gus@buyer.test') === 1, 'no second checkout, one confirmation');
  // Two browsers registering the same new address at once: the losing checkout is expired.
  const [a, b] = await Promise.all([buy(c.wB.publicId, 'hal@buyer.test'), buy(c.wB.publicId, 'hal@buyer.test')]);
  const kinds = [a.kind, b.kind].sort().join();
  const hal = await Registrant.findOne({ email: 'hal@buyer.test' });
  const unused = [...checkoutEmail.entries()].filter(([id, to]) => to === 'hal@buyer.test' && id !== hal?.payment?.checkoutSessionId).map(([id]) => id);
  check(unused.every((id) => checkouts.get(id)?.status === 'expired') && checkouts.get(hal!.payment!.checkoutSessionId)?.status === 'open', 'two browsers at once: only the checkout on the row stays open', { kinds, unused });
  // Security review 2: two retries at once on a checkout near its end end with exactly one live checkout, the row's.
  await buy(c.wB.publicId, 'ivy@buyer.test');
  const ivy = await Registrant.findOne({ email: 'ivy@buyer.test' });
  await Registrant.updateOne({ _id: ivy!._id }, { $set: { 'payment.expiresAt': new Date(Date.now() + 60_000) } });
  const both = await Promise.all([buy(c.wB.publicId, 'ivy@buyer.test'), buy(c.wB.publicId, 'ivy@buyer.test')]);
  const ivyNow = await Registrant.findById(ivy!._id);
  const ivyOpen = [...checkoutEmail.entries()].filter(([id, to]) => to === 'ivy@buyer.test' && checkouts.get(id)?.status === 'open').map(([id]) => id);
  check(ivyOpen.length === 1 && ivyOpen[0] === ivyNow?.payment?.checkoutSessionId && ivyNow?.payment?.status === 'pending', 'concurrent retries: exactly one live checkout, the one on the row', { kinds: both.map((x) => x.kind), ivyOpen, row: ivyNow?.payment?.checkoutSessionId });
  const ivyIds = [...checkoutEmail.entries()].filter(([, to]) => to === 'ivy@buyer.test').map(([id]) => id);
  check(new Set(ivyIds).size === ivyIds.length && ivyIds.length >= 2, 'each attempt got its own Stripe session', ivyIds);
}

async function replayTickets(c: Ctx): Promise<void> {
  const { publicPage } = await import('../../webinarService');
  const Webinar = (await import('../../../models/Webinar')).default;
  const { Recording } = await import('../../../models/Project');
  const { Track } = await import('../../../models/Track');
  const none = await publicPage(c.wR.publicId);
  check(none?.state === 'ended' && none.ticket?.onSale === false, 'no replay file yet: nothing on sale', { s: none?.state, t: none?.ticket });
  const rec = new mongoose.Types.ObjectId();
  await Recording.collection.insertOne({ _id: rec, sessionId: c.sR, userId: c.hostA });
  await Track.collection.insertOne({ recordingId: rec, sourceType: 'program', s3Key: 'recordings/x/program.mp4', name: 'program.mp4', createdAt: new Date() });
  const page = await publicPage(c.wR.publicId);
  check(page?.state === 'open' && page.ticket?.mode === 'replay' && page.ticket.onSale && page.spotsLeft === null, 'after the show the page sells the replay', { s: page?.state, t: page?.ticket });
  const r = await buy(c.wR.publicId, 'dee@buyer.test');
  const call = stripeCalls[stripeCalls.length - 1];
  check(r.kind === 'checkout' && call.body.get('line_items[0][price_data][product_data][name]') === 'Replay: Masterclass' && call.body.get('metadata[mode]') === 'replay', 'replay checkout', r);
  check((await Webinar.findById(c.wR._id))?.registered === 1, 'replay buyers take no live seat (capacity 1 was full)');
  await Webinar.updateOne({ _id: c.wR._id }, { $set: { 'tickets.replaySales': false } });
  const closed = await buy(c.wR.publicId, 'eve@buyer.test');
  check(closed.kind === 'refused', 'replay sales off: refused', closed);
}

async function hostSettings(c: Ctx): Promise<void> {
  const Session = (await import('../../../models/Session')).default;
  const { putWebinar } = await import('../../../controllers/webinarHostController');
  const sC = new mongoose.Types.ObjectId();
  await Session.collection.insertOne({ _id: sC, shareToken: String(sC), userId: c.hostC, name: 'No payouts', date: new Date(Date.now() + 86400000), startTime: '10:00', endTime: '11:00', timezone: 'UTC', status: 'scheduled' });
  const r = fakeRes();
  await putWebinar(req({ params: { sessionId: String(sC) }, body: { tickets: { enabled: true, price: 1500 } }, user: String(c.hostC) }), r.res);
  check(r.out.code === 400 && String(r.out.body.message).includes('Get paid'), 'tickets need a connected payout account', r.out);
  const ok = fakeRes();
  await putWebinar(req({ params: { sessionId: String(c.sA) }, body: { tickets: { price: 2500, refundPolicy: 'none' } }, user: String(c.hostA) }), ok.res);
  const t = (ok.out.body.webinar as { tickets?: { price: number; refundPolicy: string; enabled: boolean } } | undefined)?.tickets;
  check(ok.out.code === 200 && t?.price === 2500 && t.refundPolicy === 'none' && t.enabled, 'host changes price and policy', ok.out.body);
  const other = fakeRes();
  await putWebinar(req({ params: { sessionId: String(c.sA) }, body: { tickets: { price: 100 } }, user: String(c.hostB) }), other.res);
  check(other.out.code === 404, "another host cannot change this page's price");
}

async function notSetUp(c: Ctx): Promise<void> {
  const { publicPage } = await import('../../webinarService');
  const page = await publicPage(c.wB.publicId);
  check(page?.ticket?.onSale === false, 'not set up: tickets not on sale', page?.ticket);
  const r = await buy(c.wB.publicId, 'fay@buyer.test');
  check(r.kind === 'refused' && r.status === 409, 'not set up: buying refused', r);
  const h = await hook(event('checkout.session.completed', { id: 'cs_test_x0000000000', payment_status: 'paid' }, 'acct_B'));
  check(h.code === 503, 'not set up: webhook answers 503', h);
}

main().catch(async (e: Error) => {
  process.stdout.write(`FAIL crashed ${e.stack}\n`);
  await mongoose.connection.dropDatabase().catch(() => undefined);
  fs.rmSync(OUTBOX, { recursive: true, force: true });
  process.exit(1);
});
