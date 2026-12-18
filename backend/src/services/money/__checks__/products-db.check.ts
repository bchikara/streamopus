/**
 * Products, pay-per-view and revenue reports against a real local Mongo,
 * with Stripe Connect answered by the in-process fake
 * (services/payments/stub/fakeConnect.ts; no network, no money) and its
 * events delivered through the real Connect event code. Covers: the price
 * from the stored product (never the request), paid only by Stripe's
 * events, the buyer's link emailed once, download links counted against
 * the cap under concurrent requests, pay-per-view watch links, events from
 * another creator's account refused, refunds only by the creator (and from
 * the Stripe Dashboard by webhook) ending access, "email me my links" the
 * same either way, membership payments recorded once per invoice, revenue
 * totals by source and show matching the seeded payments, the CSV, and a
 * creator's deletion removing products and purchases.
 *
 *   run:   npx tsx src/services/money/__checks__/products-db.check.ts
 *   needs: a mongod (CHECK_MONGO_URI's server, own database per run, dropped
 *          at the end) and a throwaway redis-server at REDIS_HOST/REDIS_PORT.
 *          No R2: files are seeded as rows; signed links are only signed.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import dotenv from 'dotenv';
const OUTBOX = fs.mkdtempSync(path.join(os.tmpdir(), 'cue-products-outbox-'));
process.env.EMAIL_MODE = 'outbox';
process.env.EMAIL_OUTBOX_DIR = OUTBOX;
dotenv.config();
import mongoose from 'mongoose';
import type { Request, Response } from 'express';
import { closeCheckDb, openCheckDb } from '../../../utils/__checks__/checkDb';
import { signedHeader } from '../../../utils/billing/stripeSignature';

const SECRET = 'whsec_test_products';
let failed = 0;
let passed = 0;
function check(ok: boolean, name: string, detail?: unknown): void {
  if (ok) { passed++; return; }
  failed++;
  process.stdout.write(`FAIL ${name}${detail === undefined ? '' : ` ${JSON.stringify(detail)}`}\n`);
}
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const csOf = (url: string): string => url.split('/').pop() ?? '';
let evt = 0;

async function hook(type: string, object: Record<string, unknown>, account: string): Promise<Record<string, unknown>> {
  const { connectWebhook } = await import('../../../controllers/paymentsController');
  const raw = Buffer.from(JSON.stringify({ id: `evt_products_${++evt}`, object: 'event', type, created: Math.floor(Date.now() / 1000), account, data: { object } }));
  const req = { body: raw, headers: { 'stripe-signature': signedHeader(raw, SECRET, Math.floor(Date.now() / 1000)) } } as unknown as Request;
  let out: Record<string, unknown> = {};
  const res = { status() { return res; }, json(b: Record<string, unknown>) { out = b; return res; }, setHeader() { return res; } } as unknown as Response;
  await connectWebhook(req, res);
  return out;
}
const mails = (to: string, kind?: string): number => fs.readdirSync(OUTBOX).filter((f) => f.endsWith('.json'))
  .map((f) => JSON.parse(fs.readFileSync(path.join(OUTBOX, f), 'utf8')) as { to: string; kind?: string })
  .filter((m) => m.to === to && (!kind || m.kind === kind)).length;

type Ctx = { a: string; b: string; fileId: string; filePid: string; videoPid: string; showId: mongoose.Types.ObjectId };

async function setup(): Promise<Ctx> {
  const User = (await import('../../../models/User')).default;
  const PayoutAccount = (await import('../../../models/PayoutAccount')).default;
  const Product = (await import('../../../models/Product')).default;
  const models = await Promise.all([
    import('../../../models/Purchase'), import('../../../models/MemberPayment'), import('../../../models/Membership'), import('../../../models/MemberTier'),
    import('../../../models/CreatorMoney'), import('../../../models/Registrant'), import('../../../models/Tip'),
  ]);
  for (const m of [Product, ...models.map((x) => x.default)]) await (m as mongoose.Model<unknown>).init();
  await (await import('../../../models/BillingEvent')).BillingEvent.init();
  const mk = (name: string, email: string) => User.create({ name, email, password: 'Passw0rd!x', provider: 'local', emailVerified: true });
  const [a, b] = await Promise.all([mk('Ana Seller', 'ana@products.test'), mk('Ben Seller', 'ben@products.test')]);
  await PayoutAccount.create([
    { userId: a._id, stripeAccountId: 'acct_PA', cardPayments: 'active', requirementsDue: false, checkedAt: new Date() },
    { userId: b._id, stripeAccountId: 'acct_PB', cardPayments: 'active', requirementsDue: false, checkedAt: new Date() },
  ]);
  const showId = new mongoose.Types.ObjectId();
  const { Export, Project } = await import('../../../models/Project');
  const Session = (await import('../../../models/Session')).default;
  const own = await Project.create({ userId: a._id, name: 'Ana show' });
  await Session.collection.insertOne({ _id: showId, projectId: own._id, shareToken: String(showId), userId: a._id, name: 'Launch show', date: new Date(), startTime: '10:00', endTime: '11:00', timezone: 'UTC', status: 'ended', createdAt: new Date() });
  const exportId = new mongoose.Types.ObjectId();
  await Export.collection.insertOne({ _id: exportId, projectId: own._id, userId: a._id, name: 'Launch cut', status: 'ready', files: [{ key: 'exports/launch.mp4', name: 'launch.mp4', sizeBytes: 10, contentType: 'video/mp4' }], createdAt: new Date() });
  const file = await Product.create({ userId: a._id, kind: 'file', title: 'Preset pack', price: 1200, currency: 'usd', downloadCap: 3, sessionId: showId, file: { key: `money/products/${String(a._id)}/x.zip`, name: 'p.zip', ext: 'zip', size: 10, contentType: 'application/zip', label: 'ZIP' } });
  const { createVideoProduct } = await import('../products');
  const video = await createVideoProduct(String(a._id), { title: 'Watch the launch', price: 800, currency: 'usd', source: { type: 'export', id: String(exportId) } });
  if (!video.ok) throw new Error(`video product: ${video.message}`);
  return { a: String(a._id), b: String(b._id), fileId: String(file._id), filePid: file.publicId, videoPid: video.value.publicId, showId };
}

async function buy(pid: string, email: string): Promise<{ key: string; cs: string }> {
  const { startPurchase } = await import('../purchases');
  const { completeConnectCheckout } = await import('../../payments/stub/fakeConnect');
  const out = await startPurchase(pid, { email, price: 1, amount: 1, currency: 'btc' });
  if (!out.ok) throw new Error(`buy failed: ${out.message}`);
  completeConnectCheckout(csOf(out.url));
  const Purchase = (await import('../../../models/Purchase')).default;
  for (let i = 0; i < 50 && (await Purchase.findOne({ checkoutSessionId: csOf(out.url) }))?.status === 'pending'; i++) await wait(100);
  await wait(200);
  return { key: out.key, cs: csOf(out.url) };
}

async function files(c: Ctx): Promise<string> {
  const Purchase = (await import('../../../models/Purchase')).default;
  const { startPurchase, purchaseView, downloadLink, publicProduct } = await import('../purchases');
  const page = await publicProduct(c.filePid);
  check(page?.open === true && page.priceText === '$12.00' && !JSON.stringify(page).includes('money/products'), 'public page shows no storage key', page);
  check(!(await startPurchase(c.filePid, { email: 'nope' })).ok, 'bad email refused');
  const pending = await startPurchase(c.filePid, { email: 'early@buyer.test' });
  if (pending.ok) {
    const v = await purchaseView(pending.key);
    check(v?.access === false && v.status === 'pending' && !(await downloadLink(pending.key)).ok, 'nothing to download before Stripe says paid');
  }
  const { key } = await buy(c.filePid, 'sam@buyer.test');
  const row = await Purchase.findOne({ email: 'sam@buyer.test' });
  check(row?.status === 'paid' && row.amount === 1200 && row.fee === 60 && row.currency === 'usd' && String(row.sessionId) === String(c.showId), 'paid at the stored price, fee and show from the server', row?.toObject());
  check(mails('sam@buyer.test', 'purchase_access') === 1, 'access link emailed once');
  await hook('checkout.session.completed', { id: row?.checkoutSessionId, payment_status: 'paid', payment_intent: row?.paymentIntentId, metadata: { kind: 'cue-product', purchaseId: String(row?._id) } }, 'acct_PA');
  check(mails('sam@buyer.test', 'purchase_access') === 1, 'a repeated completion sends nothing more');
  const tries = await Promise.all(Array.from({ length: 6 }, () => downloadLink(key)));
  const okCount = tries.filter((t) => t.ok).length;
  check(okCount === 3 && (await Purchase.findById(row?._id))?.downloads === 3, 'cap of 3 holds under 6 concurrent requests', { okCount });
  const first = tries.find((t) => t.ok);
  check(Boolean(first?.ok && first.value.url.includes('X-Amz-Expires=300') && first.value.url.includes('attachment')), 'a short signed download link saved under its name', first);
  const last = tries.find((t) => !t.ok);
  check(Boolean(last && !last.ok && last.status === 429), 'over the cap: 429');
  check((await purchaseView('x'.repeat(32))) === null && (await purchaseView('../etc')) === null, 'unknown keys open nothing');
  return key;
}

async function video(c: Ctx): Promise<void> {
  const { watchLink, downloadLink, purchaseView } = await import('../purchases');
  const { refundPurchaseOf } = await import('../purchases');
  const Purchase = (await import('../../../models/Purchase')).default;
  const { key } = await buy(c.videoPid, 'vic@buyer.test');
  const w = await watchLink(key);
  check(w.ok && w.value.url.includes('exports/launch.mp4') && w.value.expiresIn === 1200, 'pay-per-view plays through a short signed link', w);
  check(!(await downloadLink(key)).ok, 'a video purchase has no file download');
  const row = await Purchase.findOne({ email: 'vic@buyer.test' });
  check((await refundPurchaseOf(c.b, String(row?._id))).ok === false, 'another creator cannot refund it');
  const r = await refundPurchaseOf(c.a, String(row?._id));
  await wait(600);
  check(r.ok && (await Purchase.findById(row?._id))?.status === 'refunded', 'creator refunds through Stripe');
  const after = await watchLink(key);
  check(!after.ok && after.status === 403 && (await purchaseView(key))?.access === false, 'refund ends access at once');
  check(mails('vic@buyer.test', 'purchase_refunded') === 1, 'buyer told once that access ended');
}

async function dashboardRefund(c: Ctx, key: string): Promise<void> {
  const Purchase = (await import('../../../models/Purchase')).default;
  const { purchaseView } = await import('../purchases');
  const row = await Purchase.findOne({ email: 'sam@buyer.test' });
  const other = await hook('charge.refunded', { id: 'ch_1', payment_intent: row?.paymentIntentId, amount: 1200, amount_refunded: 1200, refunded: true }, 'acct_PB');
  check(other.outcome === 'wrong-account' && (await Purchase.findById(row?._id))?.status === 'paid', "another creator's account cannot end this purchase", other);
  const own = await hook('charge.refunded', { id: 'ch_2', payment_intent: row?.paymentIntentId, amount: 1200, amount_refunded: 1200, refunded: true }, 'acct_PA');
  check(own.outcome === 'applied' && (await purchaseView(key))?.access === false, 'a Dashboard refund ends access by webhook', own);
  void c;
}

async function links(c: Ctx): Promise<void> {
  const { emailPurchaseLinks } = await import('../purchases');
  await buy(c.filePid, 'lee@buyer.test');
  await emailPurchaseLinks(c.filePid, 'lee@buyer.test');
  await emailPurchaseLinks(c.filePid, 'lee@buyer.test');
  await emailPurchaseLinks(c.filePid, 'stranger@buyer.test');
  check(mails('lee@buyer.test', 'purchase_links') === 1 && mails('stranger@buyer.test') === 0, 'links emailed once per 10 minutes, never to a non-buyer');
}

async function revenue(c: Ctx): Promise<void> {
  const Registrant = (await import('../../../models/Registrant')).default;
  const Tip = (await import('../../../models/Tip')).default;
  const Membership = (await import('../../../models/Membership')).default;
  const { revenueOf, revenueCsv } = await import('../revenue');
  const uid = new mongoose.Types.ObjectId(c.a);
  const now = Date.now();
  await Registrant.collection.insertOne({ webinarId: new mongoose.Types.ObjectId(), sessionId: c.showId, userId: uid, email: 't@x.test', name: 'T', payment: { status: 'paid', mode: 'live', accountId: 'acct_PA', checkoutSessionId: 'cs_t', amount: 2000, fee: 100, currency: 'usd', paidAt: new Date(now - 86_400_000), expiresAt: new Date() } });
  await Tip.collection.insertOne({ userId: uid, accountId: 'acct_PA', checkoutSessionId: 'cs_tip', status: 'paid', amount: 500, fee: 25, currency: 'usd', name: '=cmd', message: '', source: { kind: 'page', sessionId: null }, expiresAt: new Date(), paidAt: new Date(now - 3_600_000) });
  const mid = new mongoose.Types.ObjectId();
  await Membership.collection.insertOne({ _id: mid, userId: uid, tierId: new mongoose.Types.ObjectId(), email: 'm@x.test', name: '', accountId: 'acct_PA', checkoutSessionId: 'cs_m', subscriptionId: 'sub_rev', status: 'active', amount: 700, currency: 'usd', feePercent: 10, cancelAtPeriodEnd: false, keyHash: 'h', keySealed: 's', expiresAt: new Date(), startedAt: new Date(now - 10 * 86_400_000) });
  const inv = { id: 'in_rev_1', object: 'invoice', subscription: 'sub_rev', amount_paid: 700, currency: 'usd', status_transitions: { paid_at: Math.floor(now / 1000) - 60 } };
  // The membership's subscription is not in the fake Stripe, so the re-read fails after the payment is recorded; Stripe would retry.
  await hook('invoice.paid', inv, 'acct_PA').catch(() => undefined);
  await hook('invoice.paid', { ...inv }, 'acct_PB').catch(() => undefined);
  const rev = await revenueOf(c.a, { from: now - 30 * 86_400_000, to: now + 60_000 }, now);
  const usd = rev.currencies.find((x) => x.currency === 'usd');
  const by = (k: string) => usd?.bySource.find((s) => s.key === k)?.totals;
  // Products: 1200 (sam, Dashboard-refunded) + 800 (vic, refunded) + 1200 (lee). Fees 5%.
  check(by('products')?.gross === 3200 && by('products')?.refunds === 2000 && by('products')?.fees === 60 && by('products')?.net === 1140, 'products: gross, refunds, fee, net', by('products'));
  check(by('tickets')?.gross === 2000 && by('tips')?.gross === 500 && by('memberships')?.gross === 700 && by('memberships')?.fees === 70, 'tickets, tips, one membership payment (another account ignored)', usd?.bySource);
  check(usd?.totals.gross === 6400 && usd.totals.net === 6400 - 2000 - (60 + 100 + 25 + 70), 'totals match the seeded payments', usd?.totals);
  check(usd?.byShow.find((s) => s.key === String(c.showId))?.totals.gross === 2000 + 2400 && rev.shows[String(c.showId)] === 'Launch show', 'by show (the video came from an export with no show)', usd?.byShow);
  check(rev.members[0]?.mrr === 700 && rev.members[0].active === 1 && rev.everSold, 'MRR and active members');
  const csv = await revenueCsv(c.a, { from: now - 30 * 86_400_000, to: now + 60_000 });
  check(csv.split('\r\n').filter(Boolean).length === 1 + 6 + 2 && csv.includes('"Launch show"') && !csv.includes('=cmd'), 'CSV: every payment and refund, no buyer-typed text', csv);
  const empty = await revenueOf(c.b, { from: now - 86_400_000, to: now }, now);
  check(empty.currencies.length === 0 && !empty.everSold, 'a creator with no sales gets an empty report');
}

async function sponsors(c: Ctx): Promise<void> {
  const { createDeal, updateDeal, dealsOf, sponsorTagFor } = await import('../sponsors');
  const { Recording, Export } = await import('../../../models/Project');
  const take = new mongoose.Types.ObjectId();
  await Recording.collection.insertOne({ _id: take, sessionId: c.showId, userId: new mongoose.Types.ObjectId(c.a), status: 'ready', createdAt: new Date() });
  check(!(await createDeal(c.b, { brand: 'Sneaky', sessionIds: [String(c.showId)] })).ok, "a deal cannot name another creator's show");
  check((await sponsorTagFor(take)) === null, 'no deal: not sponsored');
  const deal = await createDeal(c.a, { brand: 'Acme', link: 'https://acme.test/cue', dueAt: Date.now() - 86_400_000, amount: 50000, currency: 'usd', sessionIds: [String(c.showId)] });
  check(deal.ok && deal.value.state === 'overdue' && deal.value.shows[0]?.name === 'Launch show', 'deal saved, overdue, its show named', deal);
  const tag = await sponsorTagFor(take);
  check(tag?.brand === 'Acme' && tag.link === 'https://acme.test/cue', 'a take of a covered show is sponsored', tag);
  if (deal.ok) {
    const paid = await updateDeal(c.a, deal.value.id, { paid: true });
    check(paid.ok && paid.value.state === 'paid' && paid.value.paidAt !== null, 'marked paid');
    check(!(await updateDeal(c.b, deal.value.id, { paid: false })).ok, "another creator cannot change it");
    await updateDeal(c.a, deal.value.id, { archived: true });
    check((await sponsorTagFor(take)) === null, 'an archived deal no longer tags posts');
  }
  const other = new mongoose.Types.ObjectId();
  await Recording.collection.insertOne({ _id: other, userId: new mongoose.Types.ObjectId(c.a), status: 'ready', createdAt: new Date() });
  const ex = new mongoose.Types.ObjectId();
  await Export.collection.insertOne({ _id: ex, userId: new mongoose.Types.ObjectId(c.a), recordingId: other, name: 'Cut', status: 'ready', doc: { markers: [{ id: 'm1', at: 3, label: 'Ad read', sponsor: true }] }, createdAt: new Date() });
  const marked = await sponsorTagFor(other, ex);
  check(marked?.brand === null && marked.link === '', 'an export with a sponsor-read marker is sponsored (no brand named)');
  check((await dealsOf(c.a)).length === 1 && (await dealsOf(c.b)).length === 0, 'deals are per creator');
}

/** Pay-per-view of a workspace export follows the workspace: its approval rule, and the seller still being a member. */
async function workspaceGate(c: Ctx): Promise<void> {
  const { Export, Project } = await import('../../../models/Project');
  const { Workspace } = await import('../../../models/Workspace');
  const { createVideoProduct, sourcesOf } = await import('../products');
  const { publicProduct } = await import('../purchases');
  const now = new Date();
  const editor = new mongoose.Types.ObjectId(c.b);
  const team = await Workspace.create({ name: 'Gate team', ownerId: new mongoose.Types.ObjectId(c.a), members: [{ userId: new mongoose.Types.ObjectId(c.a), role: 'owner', joinedAt: now }, { userId: editor, role: 'editor', joinedAt: now }], settings: { requireApproval: true } });
  const show = await Project.create({ userId: new mongoose.Types.ObjectId(c.a), workspaceId: team._id, name: 'Team show' });
  const ex = { _id: new mongoose.Types.ObjectId() };
  await Export.collection.insertOne({ _id: ex._id, projectId: show._id, userId: editor, name: 'Team cut', format: 'mp4', kind: 'video', status: 'ready', files: [{ key: 'exports/team.mp4', name: 'team.mp4', sizeBytes: 10, contentType: 'video/mp4' }], createdAt: now });
  const ask = () => createVideoProduct(c.b, { title: 'Team cut', price: 500, currency: 'usd', source: { type: 'export', id: String(ex._id) } });
  check(!(await ask()).ok && !(await sourcesOf(c.b)).some((x) => x.id === String(ex._id)), 'an unapproved export of a workspace that requires approval cannot be sold');
  await Workspace.updateOne({ _id: team._id }, { $set: { 'settings.requireApproval': false } });
  const made = await ask();
  check(made.ok && (await publicProduct(made.ok ? made.value.publicId : ''))?.open === true, 'without the rule an editor sells it', made);
  await Workspace.updateOne({ _id: team._id }, { $pull: { members: { userId: editor } } });
  check((await publicProduct(made.ok ? made.value.publicId : ''))?.open !== true, 'a seller removed from the workspace stops selling its export at once');
}

/**
 * A replay belongs where its take is filed, never where the session says: Session.projectId is the
 * host's to change. A seller removed from a workspace who points their session at a show of their own
 * (directly, or through PUT /api/sessions/:id) still cannot sell the workspace's recording.
 */
async function replayBinding(c: Ctx): Promise<void> {
  const { Project, Recording } = await import('../../../models/Project');
  const { Track } = await import('../../../models/Track');
  const { Workspace } = await import('../../../models/Workspace');
  const Session = (await import('../../../models/Session')).default;
  const { createVideoProduct } = await import('../products');
  const { publicProduct } = await import('../purchases');
  const { updateSession } = await import('../../../controllers/sessionController');
  const oid = (x: string) => new mongoose.Types.ObjectId(x);
  const now = new Date();
  const team = await Workspace.create({ name: 'Replay team', ownerId: oid(c.a), members: [{ userId: oid(c.a), role: 'owner', joinedAt: now }, { userId: oid(c.b), role: 'editor', joinedAt: now }] });
  const teamShow = await Project.create({ userId: oid(c.a), workspaceId: team._id, name: 'Team live' });
  const mine = await Project.create({ userId: oid(c.b), name: 'Ben own show' });
  const sessionId = new mongoose.Types.ObjectId();
  await Session.collection.insertOne({ _id: sessionId, projectId: teamShow._id, shareToken: String(sessionId), userId: oid(c.b), name: 'Team episode', date: now, startTime: '10:00', endTime: '11:00', timezone: 'UTC', status: 'ended', createdAt: now });
  const take = new mongoose.Types.ObjectId();
  await Recording.collection.insertOne({ _id: take, projectId: teamShow._id, sessionId, name: 'Take 1', status: 'ready', createdAt: now });
  await Track.collection.insertOne({ recordingId: take, participantId: oid(c.b), sourceType: 'program', type: 'video', s3Key: 'program/team.mp4', createdAt: now });
  const sell = () => createVideoProduct(c.b, { title: 'Team episode', price: 500, currency: 'usd', source: { type: 'replay', id: String(sessionId) } });
  const made = await sell();
  check(made.ok, 'a member who can edit the show sells its replay', made);
  await Workspace.updateOne({ _id: team._id }, { $pull: { members: { userId: oid(c.b) } } });
  check(!(await sell()).ok && (await publicProduct(made.ok ? made.value.publicId : ''))?.open !== true, 'removed from the workspace: no new sale, the old product stops');
  let code = 0;
  const res = { status(n: number) { code = n; return res; }, json() { return res; }, setHeader() { return res; } } as unknown as Response;
  await updateSession({ params: { id: String(sessionId) }, body: { projectId: String(mine._id) }, user: { userId: oid(c.b) }, headers: {} } as unknown as Request, res);
  const after = await Session.findById(sessionId).select('projectId').lean<{ projectId: mongoose.Types.ObjectId }>();
  check(code === 403 && String(after?.projectId) === String(teamShow._id), 'the session cannot be moved out of a show the host can no longer edit', { code });
  await Session.updateOne({ _id: sessionId }, { $set: { projectId: mine._id } });
  check(!(await sell()).ok && (await publicProduct(made.ok ? made.value.publicId : ''))?.open !== true, 'a session pointed at the seller\'s own show still cannot sell the workspace take');
}

async function deletion(c: Ctx): Promise<void> {
  const Product = (await import('../../../models/Product')).default;
  const Purchase = (await import('../../../models/Purchase')).default;
  const { forgetMoneyOf } = await import('../privacy');
  await forgetMoneyOf(c.a);
  check(!(await Product.exists({ userId: c.a })) && !(await Purchase.exists({ userId: c.a })), 'deleting the creator removes products and purchases');
}

async function main(): Promise<void> {
  await openCheckDb('products');
  const { paymentsConfigFrom, setPaymentsConfigForChecks, STUB_CONNECT_KEY } = await import('../../../config/payments');
  setPaymentsConfigForChecks(paymentsConfigFrom({ secretKey: STUB_CONNECT_KEY, webhookSecret: SECRET, feePercent: 5, apiVersion: '2026-11-18.endive', tipFeePercent: 5, memberFeePercent: 10, productFeePercent: 5 }));
  try {
    const c = await setup();
    const key = await files(c);
    await video(c);
    await dashboardRefund(c, key);
    await links(c);
    await revenue(c);
    await sponsors(c);
    await workspaceGate(c);
    await replayBinding(c);
    await deletion(c);
  } finally {
    await closeCheckDb();
    fs.rmSync(OUTBOX, { recursive: true, force: true });
  }
  process.stdout.write(`${failed ? 'FAILED' : 'ALL PASS'}: ${passed} passed, ${failed} failed\n`);
  process.exit(failed ? 1 : 0);
}

void main();
