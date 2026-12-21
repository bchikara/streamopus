/**
 * The trial funnel against a real Mongo (tracker grow-funnel-analytics):
 *  - track() writes the funnel even with PostHog off (no ANALYTICS_KEY):
 *    sign-up makes the row (Google sign-ups count as verified), each step is
 *    set once and a repeat or a retried job never moves it;
 *  - an invite counts only for the guest role; a paid plan once, with its
 *    plan; activity on trial day 7-13 marks day 7, earlier activity does not;
 *  - guests and accounts that turned off "Share product usage" are never
 *    written; opting out removes the row; account deletion's growth cleanup
 *    removes it too;
 *  - the hourly trial pass sends went_read_only for a trial that just ended;
 *  - loadFunnel: steps, conversion from the step before, medians, weekly
 *    cohorts, trial-to-paid by plan, the biggest drop, the source filter and
 *    counts; the admin endpoint answers aggregates only (no ids, names or
 *    emails) and writes a staff audit line.
 *
 *   run:   npx tsx src/services/analytics/__checks__/funnel-db.check.ts
 *   needs: CHECK_MONGO_URI (own mongod; a database of its own, dropped at the
 *          end). Email goes to a temporary outbox. No Redis, no PostHog.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import dotenv from 'dotenv';
const OUTBOX = fs.mkdtempSync(path.join(os.tmpdir(), 'cue-funnel-outbox-'));
process.env.EMAIL_MODE = 'outbox';
process.env.EMAIL_OUTBOX_DIR = OUTBOX;
process.env.ANALYTICS_KEY = '';
dotenv.config();
import mongoose from 'mongoose';
import type { Request, Response } from 'express';
import { closeCheckDb, openCheckDb } from '../../../utils/__checks__/checkDb';

let failed = 0;
let passed = 0;
function check(ok: boolean, name: string, detail?: unknown): void {
  if (ok) { passed++; return; }
  failed++;
  process.stdout.write(`FAIL ${name}${detail === undefined ? '' : ` ${JSON.stringify(detail)}`}\n`);
}
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function until(fn: () => Promise<boolean>, ms = 5000): Promise<boolean> {
  const end = Date.now() + ms;
  while (Date.now() < end) { if (await fn()) return true; await pause(50); }
  return false;
}

const DAY = 86_400_000;
type Row = Record<string, unknown> & { signedUpAt?: Date; via?: string; paidPlan?: string };

async function main(): Promise<void> {
  await openCheckDb('funnel');
  const { default: User } = await import('../../../models/User');
  const { FunnelProgress } = await import('../../../models/FunnelProgress');
  const { track } = await import('../track');
  const { loadFunnel, noteFunnel } = await import('../funnel');
  const row = async (id: unknown): Promise<Row | null> => FunnelProgress.findOne({ userId: id }).lean<Row>();
  const mk = (email: string, extra: Record<string, unknown> = {}) => User.create({ name: 'Check', email, password: 'Secret-pass-123', provider: 'local', emailVerified: false, ...extra });

  // Emission: sign-up, then each step once.
  const a = await mk('funnel-a@example.test');
  track(a._id, 'signed_up', { method: 'email', via: 'referral' });
  check(await until(async () => Boolean(await row(a._id))), 'sign-up makes the funnel row with PostHog off');
  const first = await row(a._id);
  check(first?.via === 'referral' && !first?.verifiedAt, 'source kept; an email sign-up is not verified yet', first);
  track(a._id, 'email_verified', {});
  track(a._id, 'recording_finished', { minutes: 12 });
  track(a._id, 'invite_sent', { people: 1, role: 'producer' });
  check(await until(async () => Boolean((await row(a._id))?.contentAt)), 'first recording marks content');
  const r1 = await row(a._id);
  check(r1?.verifiedAt instanceof Date && !r1?.inviteAt, 'verified set; a producer invite is not a guest invite', r1);
  const contentAt = (r1?.contentAt as Date).getTime();
  await pause(20);
  track(a._id, 'media_added', { video: true });
  track(a._id, 'invite_sent', { people: 2, role: 'guest' });
  track(a._id, 'plan_changed', { from: 'trial', to: 'pro', upgrade: true });
  check(await until(async () => Boolean((await row(a._id))?.paidAt)), 'paid marked');
  await pause(100);
  const r2 = await row(a._id);
  check((r2?.contentAt as Date).getTime() === contentAt, 'a later upload does not move the first content step');
  check(r2?.inviteAt instanceof Date && r2?.paidPlan === 'pro', 'guest invite and first paid plan', r2);
  track(a._id, 'plan_changed', { from: 'pro', to: 'business', upgrade: true });
  await pause(150);
  check((await row(a._id))?.paidPlan === 'pro', 'an upgrade between paid plans keeps the first paid plan');
  check(!(await row(a._id))?.day7At, 'activity on day 0 is not day 7');
  await noteFunnel(String(a._id), 'app_opened', {}, new Date(Date.now() + 8 * DAY));
  check((await row(a._id))?.day7At instanceof Date, 'activity on day 8 marks day 7');

  // Social sign-up counts as verified; guests and opted-out accounts are never written.
  const g = await mk('funnel-g@example.test', { provider: 'google', emailVerified: true });
  track(g._id, 'signed_up', { method: 'google', via: 'direct' });
  check(await until(async () => Boolean((await row(g._id))?.verifiedAt)), 'Google sign-up is verified at once');
  const guest = await mk('funnel-guest@example.invalid', { provider: 'guest' });
  const out = await mk('funnel-out@example.test', { analyticsOptOut: true });
  track(guest._id, 'signed_up', { method: 'email', via: 'direct' });
  track(out._id, 'signed_up', { method: 'email', via: 'direct' });
  await pause(200);
  check(!(await row(guest._id)) && !(await row(out._id)), 'guests and opted-out accounts are not counted');

  // Opt-out removes the row; account deletion's growth cleanup too.
  const { putPreference } = await import('../../../controllers/analyticsController');
  let status = 0;
  const res = { status(n: number) { status = n; return this; }, json() { if (!status) status = 200; return this; } } as unknown as Response;
  await putPreference({ user: { userId: String(g._id) }, body: { share: false } } as unknown as Request, res);
  check(status === 200 && !(await row(g._id)), 'turning off Share product usage removes the funnel row');
  const { forgetGrowthOf } = await import('../../growth/privacy');
  const d = await mk('funnel-d@example.test');
  await noteFunnel(String(d._id), 'signed_up', { method: 'email', via: 'badge' });
  await forgetGrowthOf(d._id as mongoose.Types.ObjectId);
  check(!(await row(d._id)), 'account deletion removes the funnel row');

  // The trial pass sends went_read_only once a trial has just ended.
  const e = await mk('funnel-e@example.test', { emailVerified: true, trialEndsAt: new Date(Date.now() - DAY / 2) });
  await noteFunnel(String(e._id), 'signed_up', { method: 'email', via: 'direct' }, new Date(Date.now() - 14.5 * DAY));
  const { trialPass } = await import('../../billing/trialPass');
  await trialPass(new Date());
  check(await until(async () => Boolean((await row(e._id))?.readOnlyAt)), 'a trial that just ended is marked read-only');

  await aggregation(FunnelProgress, loadFunnel);
  await adminEndpoint();
}

async function aggregation(FunnelProgress: typeof import('../../../models/FunnelProgress').FunnelProgress, loadFunnel: typeof import('../funnel').loadFunnel): Promise<void> {
  await FunnelProgress.deleteMany({});
  const now = new Date('2026-12-16T12:00:00Z');
  const at = (days: number, hours = 0) => new Date(now.getTime() - days * DAY + hours * 3_600_000);
  const oid = () => new mongoose.Types.ObjectId();
  const signup = at(20);
  await FunnelProgress.insertMany([
    { userId: oid(), signedUpAt: signup, via: 'direct', verifiedAt: at(20, 2), contentAt: at(20, 6), clipAt: at(19), paidAt: at(10), paidPlan: 'creator' },
    { userId: oid(), signedUpAt: signup, via: 'direct', verifiedAt: at(20, 4), contentAt: at(18), readOnlyAt: at(6) },
    { userId: oid(), signedUpAt: signup, via: 'referral', verifiedAt: at(20, 1) },
    { userId: oid(), signedUpAt: signup, via: 'referral' },
    { userId: oid(), signedUpAt: at(2), via: 'badge', verifiedAt: at(2, 1) },
    { userId: oid(), signedUpAt: at(400), via: 'direct' },
  ]);
  const f = await loadFunnel({ weeks: 12, via: null }, now);
  check(f.total === 5, 'window leaves out older sign-ups', f.total);
  const step = (id: string) => f.steps.find((s) => s.id === id);
  check(step('verified')?.reached === 4 && step('verified')?.fromPrev === 0.8, 'verified: 4 of 5', step('verified'));
  check(step('content')?.reached === 2 && step('content')?.fromPrev === 0.5, 'content: 2 of the 4 verified', step('content'));
  check(step('content')?.medianHoursFromPrev === 24, 'median gap verified -> content (4 h and 44 h)', step('content'));
  check(step('clip')?.reached === 1 && step('post')?.reached === 0, 'clip 1, post 0');
  check(f.topDrop?.id === 'post' && f.topDrop.fromPrev === 0, 'biggest drop is the first step nobody reached from the one before', f.topDrop);
  check(f.plans.trialsEnded === 4 && f.plans.paid === 1 && f.plans.rate === 0.25, 'trial to paid counts only ended trials', f.plans);
  check(f.plans.byPlan.find((p) => p.plan === 'creator')?.paid === 1 && f.plans.byPlan.find((p) => p.plan === 'pro')?.paid === 0, 'paid by plan', f.plans.byPlan);
  check(f.readOnly.count === 1, 'read-only counted', f.readOnly);
  check(f.cohorts.length === 2 && f.cohorts[0].week === '2026-12-14' && f.cohorts[1].week === '2026-11-23' && f.cohorts[1].signups === 4, 'weekly cohorts, newest first, Monday weeks', f.cohorts.map((c) => [c.week, c.signups]));
  check(f.sources.direct === 2 && f.sources.referral === 2 && f.sources.badge === 1 && f.sources.guest_end === 0, 'source counts', f.sources);
  const ref = await loadFunnel({ weeks: 12, via: 'referral' }, now);
  check(ref.total === 2 && ref.sources.direct === 2 && ref.via === 'referral', 'source filter keeps the counts of every source', ref);
  const empty = await loadFunnel({ weeks: 12, via: 'guest_end' }, now);
  check(empty.total === 0 && empty.topDrop === null && empty.plans.rate === 0, 'an empty filter is zeros, not errors', empty);
}

async function adminEndpoint(): Promise<void> {
  const { getFunnel } = await import('../../../controllers/adminFunnelController');
  const { StaffAudit } = await import('../../../models/StaffAudit');
  const staff = new mongoose.Types.ObjectId();
  let body: Record<string, unknown> = {};
  const res = { status() { return this; }, json(b: Record<string, unknown>) { body = b; return this; } } as unknown as Response;
  await getFunnel({ user: { userId: String(staff) }, query: { weeks: '99', via: 'nope' } } as unknown as Request, res);
  const f = body.funnel as { weeks: number; via: string | null } | undefined;
  check(body.success === true && f?.weeks === 12 && f?.via === null, 'bad filters fall back to 12 weeks, every source', body);
  const text = JSON.stringify(body);
  check(!/userId|@|[a-f0-9]{24}/.test(text), 'the answer carries no ids or addresses');
  check(Boolean(await StaffAudit.findOne({ actorId: staff, action: 'funnel.view' })), 'the read is in the staff audit log');
}

main()
  .catch((e: unknown) => { failed++; process.stdout.write(`FAIL crashed ${String((e as Error)?.stack ?? e)}\n`); })
  .finally(async () => {
    await closeCheckDb().catch(() => undefined);
    fs.rmSync(OUTBOX, { recursive: true, force: true });
    process.stdout.write(`\n${passed}/${passed + failed} passed\n`);
    process.exit(failed ? 1 : 0);
  });
