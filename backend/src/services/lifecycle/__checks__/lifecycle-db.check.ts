/**
 * Lifecycle and billing reminder email against a real Mongo, with the
 * test-only fake Stripe (BILLING_STUB) and the outbox:
 *  - activation (welcome, first show) goes once per account, never to a
 *    guest, never when tips are off; a second pass sends nothing;
 *  - usage at 80% and the weekly digest go once per month / week;
 *  - win-back goes once after 30 quiet days;
 *  - cancel at period end from Settings: plan kept, one confirmation even
 *    after Stripe's own event arrives; reactivate: one email;
 *  - the renewal reminder: amount and date, once per period end;
 *  - a lifecycle unsubscribe turns that topic off.
 *
 *   run:   npx tsx src/services/lifecycle/__checks__/lifecycle-db.check.ts
 *   needs: a mongod (CHECK_MONGO_URI's server, default localhost:27017; a
 *          database of its own per run, dropped at the end) and a throwaway
 *          redis-server at REDIS_HOST/REDIS_PORT. Email goes to a temporary outbox.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import dotenv from 'dotenv';
const OUTBOX = fs.mkdtempSync(path.join(os.tmpdir(), 'cue-lifecycle-outbox-'));
process.env.EMAIL_MODE = 'outbox';
process.env.EMAIL_OUTBOX_DIR = OUTBOX;
process.env.BILLING_STUB = '1';
dotenv.config();
import mongoose from 'mongoose';
import { closeCheckDb, openCheckDb } from '../../../utils/__checks__/checkDb';

let failed = 0;
let passed = 0;
function check(ok: boolean, name: string, detail?: unknown): void {
  if (ok) { passed++; return; }
  failed++;
  process.stdout.write(`FAIL ${name}${detail === undefined ? '' : ` ${JSON.stringify(detail)}`}\n`);
}

const DAY = 86_400_000;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

interface Mail { to: string; kind?: string; subject: string; text?: string; headers?: Record<string, string> }
function mails(to: string, kind?: string): Mail[] {
  return fs.readdirSync(OUTBOX).filter((f) => f.endsWith('.json'))
    .map((f) => JSON.parse(fs.readFileSync(path.join(OUTBOX, f), 'utf8')) as Mail)
    .filter((m) => m.to === to && (!kind || m.kind === kind));
}

async function load() {
  return {
    User: (await import('../../../models/User')).default,
    Usage: (await import('../../../models/Usage')).Usage,
    Clip: (await import('../../../models/Clip')).Clip,
    passes: await import('../passes'),
    renewals: await import('../../billing/renewalReminders'),
    account: await import('../../billing/billingAccount'),
    fake: await import('../../billing/stub/fakeStripe'),
    unsub: await import('../../email/unsubscribe'),
  };
}
type M = Awaited<ReturnType<typeof load>>;

async function person(m: M, name: string, over: Record<string, unknown> = {}): Promise<{ id: mongoose.Types.ObjectId; email: string }> {
  const email = `${name}-${Date.now()}@cue.check`;
  const u = await m.User.create({ name, email, provider: 'local', emailVerified: true, ...over });
  if (over.createdAt) await m.User.collection.updateOne({ _id: u._id as mongoose.Types.ObjectId }, { $set: { createdAt: over.createdAt } });
  return { id: u._id as mongoose.Types.ObjectId, email };
}

async function activation(m: M): Promise<string> {
  const now = new Date();
  const a = await person(m, 'ana', { createdAt: new Date(now.getTime() - 2 * DAY) });
  const g = await person(m, 'guest', { provider: 'guest', createdAt: new Date(now.getTime() - 2 * DAY) });
  const off = await person(m, 'quiet', { createdAt: new Date(now.getTime() - 2 * DAY), notificationPrefs: { email: [], lifecycleOff: ['tips'] } });
  const unverified = await person(m, 'new', { emailVerified: false, createdAt: new Date(now.getTime() - 2 * DAY) });
  await m.passes.activationPass(now);
  check(mails(a.email, 'lifecycle_welcome').length === 1 && mails(a.email, 'lifecycle_first_show').length === 1, 'two days in, nothing recorded: welcome and first show', mails(a.email).map((x) => x.kind));
  const first = mails(a.email, 'lifecycle_welcome')[0];
  check(Boolean(first?.headers?.['List-Unsubscribe']), 'lifecycle mail carries one-click unsubscribe');
  check(mails(g.email).length === 0 && mails(off.email).length === 0 && mails(unverified.email).length === 0, 'guest, tips off, unverified: nothing');
  await m.passes.activationPass(now);
  await m.passes.activationPass(new Date(now.getTime() + DAY));
  check(mails(a.email, 'lifecycle_welcome').length === 1 && mails(a.email, 'lifecycle_first_show').length === 1, 'later passes never repeat them');
  return String(a.id);
}

async function usageAndDigest(m: M, ana: string): Promise<void> {
  const uid = new mongoose.Types.ObjectId(ana);
  const email = (await m.User.findById(uid).lean<{ email: string }>())?.email ?? '';
  const { period } = await import('../../usage');
  // Creator (10 recording hours a month; no free plan since 2026-12-19).
  await m.User.updateOne({ _id: uid }, { $set: { plan: 'creator' } });
  await m.Usage.create({ userId: uid, period: period(), aiSeconds: Math.round(10 * 3600 * 0.85), streamSeconds: 0 });
  await m.passes.usagePass();
  await m.passes.usagePass();
  const near = mails(email, 'lifecycle_usage_near');
  check(near.length === 1 && /85% used/.test(near[0].text ?? ''), 'usage at 85%: one heads-up a month', near.map((x) => x.text));

  const { lastWeek } = await import('../lifecycleRules');
  const w = lastWeek(new Date());
  await m.Clip.collection.insertOne({ userId: uid, recordingId: new mongoose.Types.ObjectId(), status: 'suggested', createdAt: new Date(w.from.getTime() + DAY) });
  await m.passes.digestPass();
  await m.passes.digestPass();
  const digest = mails(email, 'lifecycle_digest');
  check(digest.length === 1 && digest[0].subject === 'Your week on Cue: 1 clips, 0 posts', 'weekly digest once, with the numbers', digest.map((x) => x.subject));
}

async function winback(m: M): Promise<void> {
  const d = await person(m, 'drift', { createdAt: new Date(Date.now() - 200 * DAY), lastActiveAt: new Date(Date.now() - 35 * DAY) });
  await m.passes.winbackPass();
  await m.passes.winbackPass();
  check(mails(d.email, 'lifecycle_winback').length === 1, 'win-back once after 30 quiet days');
}

async function subscribe(m: M): Promise<{ id: string; email: string; sub: string }> {
  const e = await person(m, 'payer', { createdAt: new Date(Date.now() - 100 * DAY) });
  const id = String(e.id);
  const { url } = await m.account.startCheckout(id, 'pro', 'month');
  check(Boolean(url && /\/api\/billing\/stub\/checkout\//.test(url)), 'stub checkout gives its own page', url);
  m.fake.completeCheckout(String(url?.split('/').pop()));
  await sleep(1500);
  const b = (await m.User.findById(e.id).lean<{ billing?: { status?: string; subscriptionId?: string }; plan?: string }>());
  check(b?.billing?.status === 'active' && b.plan === 'pro', 'checkout completed through the webhook path', b);
  return { id, email: e.email, sub: String(b?.billing?.subscriptionId) };
}

async function cancelAndRenew(m: M): Promise<void> {
  const p = await subscribe(m);
  const ended = await m.account.setCancel(p.id, true, 'too_expensive');
  check(ended.subscription?.cancelAtPeriodEnd === true && ended.effectivePlan === 'pro', 'cancel at period end: plan kept until then', ended.subscription);
  await sleep(1200);
  const confirm = mails(p.email, 'billing_cancel_scheduled');
  check(confirm.length === 1 && /stays in your account/.test(confirm[0].text ?? '') && /do=reactivate/.test(confirm[0].text ?? ''), 'one confirmation, even after Stripe\'s event: content kept, reactivate link', confirm.length);
  await m.renewals.renewalReminderPass();
  m.fake.renewIn(p.sub, 2);
  await sleep(1000);
  await m.renewals.renewalReminderPass();
  check(mails(p.email, 'billing_renewal_reminder').length === 0, 'a plan set to end gets no renewal reminder');

  const back = await m.account.setCancel(p.id, false);
  await sleep(1200);
  check(back.subscription?.cancelAtPeriodEnd === false && mails(p.email, 'billing_reactivated').length === 1, 'reactivate: renews again, one email');
  await m.renewals.renewalReminderPass();
  await m.renewals.renewalReminderPass();
  const r = mails(p.email, 'billing_renewal_reminder');
  check(r.length === 1 && (r[0].text ?? '').includes('$49.00') && /do=cancel/.test(r[0].text ?? ''), 'renewal reminder 3 days ahead: amount and cancel link, once', r.map((x) => x.text));
}

async function concurrentEvents(m: M): Promise<void> {
  const { billingDiff, saveAccount } = await import('../../billing/webhookStore');
  const d = billingDiff({ customerId: 'cus_1', status: 'active', currentPeriodEnd: new Date(5) }, { customerId: 'cus_1', currentPeriodEnd: new Date(5), trialEnd: new Date(1) });
  check(JSON.stringify(Object.keys(d.set)) === '["billing.status"]' && Object.keys(d.unset).join() === 'billing.trialEnd', 'only changed billing fields are written', d);
  // Two events read the same starting state and are saved in the "wrong" order: neither undoes the other.
  const u = await person(m, 'race');
  const id = String(u.id);
  await saveAccount(id, { status: 'active', plan: 'pro', subscriptionId: 'sub_r' }, 'pro', {});
  await saveAccount(id, { customerId: 'cus_r', subscriptionId: 'sub_r' }, 'free', {});
  const b = (await m.User.findById(u.id).lean<{ billing?: { status?: string; customerId?: string } }>())?.billing;
  check(b?.status === 'active' && b.customerId === 'cus_r', 'checkout and subscription events applied at once both stick', b);
}

async function unsubscribe(m: M, ana: string): Promise<void> {
  const r = await m.unsub.applyUnsubscribe({ t: 'lifecycle', userId: ana, topic: 'digest' });
  const u = await m.User.findById(ana).lean<{ notificationPrefs?: { lifecycleOff?: string[] } }>();
  check(r.ok && (u?.notificationPrefs?.lifecycleOff ?? []).includes('digest'), 'one-click unsubscribe turns the digest off');
}

async function main(): Promise<void> {
  await openCheckDb('lifecycle');
  const m = await load();
  const ana = await activation(m);
  await usageAndDigest(m, ana);
  await winback(m);
  await cancelAndRenew(m);
  await concurrentEvents(m);
  await unsubscribe(m, ana);
  await closeCheckDb();
  fs.rmSync(OUTBOX, { recursive: true, force: true });
  process.stdout.write(`lifecycle-db: ${passed} passed, ${failed} failed\n`);
  process.exit(failed ? 1 : 0);
}

main().catch(async (e: Error) => {
  process.stdout.write(`FAIL crashed ${e.stack}\n`);
  await closeCheckDb().catch(() => undefined);
  fs.rmSync(OUTBOX, { recursive: true, force: true });
  process.exit(1);
});
