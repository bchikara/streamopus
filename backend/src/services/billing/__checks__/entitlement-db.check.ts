/**
 * The trial gates against a real Mongo (owner decision 2026-12-19; security
 * review 2026-12-19: the gate follows the RESOURCE's payer):
 *  - a member of two workspaces, one paid (Business) and one whose owner's
 *    trial ended, is refused on the ended workspace's recording, clip, edit,
 *    session, social post, social account and workspace, and allowed on the
 *    paid one's, whichever workspace they have switched to;
 *  - record start / go live / invites (refuseForSession) follow the show's
 *    payer: a guest whose own trial ended records in a paid show, nobody
 *    records in an ended one; new sessions and new posts follow the caller /
 *    the workspace they land in;
 *  - usage refusals say "read-only"; trial usage counts over the whole trial;
 *  - the clip label follows the show's payer; sign-in starts an older
 *    account's trial once;
 *  - trial emails: started, 3 days, tomorrow, ended, once each; with
 *    READONLY_CLEANUP a warning first, then the recordings go to the Trash.
 *
 *   run:   npx tsx src/services/billing/__checks__/entitlement-db.check.ts
 *   needs: CHECK_MONGO_URI (own mongod; a database of its own, dropped at the
 *          end) and a throwaway redis-server at REDIS_HOST/REDIS_PORT. Email
 *          goes to a temporary outbox.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import dotenv from 'dotenv';
const OUTBOX = fs.mkdtempSync(path.join(os.tmpdir(), 'cue-trial-outbox-'));
process.env.EMAIL_MODE = 'outbox';
process.env.EMAIL_OUTBOX_DIR = OUTBOX;
process.env.USAGE_ENFORCE = 'true';
process.env.READONLY_CLEANUP = 'true';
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

const DAY = 86_400_000;
type Id = mongoose.Types.ObjectId;
const oid = () => new mongoose.Types.ObjectId();

function mails(to: string, kind?: string): Array<{ kind?: string }> {
  return fs.readdirSync(OUTBOX).filter((f) => f.endsWith('.json'))
    .map((f) => JSON.parse(fs.readFileSync(path.join(OUTBOX, f), 'utf8')) as { to: string; kind?: string })
    .filter((m) => m.to === to && (!kind || m.kind === kind));
}

async function load() {
  return {
    User: (await import('../../../models/User')).default,
    Workspace: (await import('../../../models/Workspace')).Workspace,
    Project: (await import('../../../models/Project')).Project,
    Recording: (await import('../../../models/Project')).Recording,
    Edit: (await import('../../../models/Project')).Edit,
    Clip: (await import('../../../models/Clip')).Clip,
    Session: (await import('../../../models/Session')).default,
    SocialPost: (await import('../../../models/SocialPost')).SocialPost,
    SocialAccount: (await import('../../../models/SocialAccount')).SocialAccount,
    LifecycleSend: (await import('../../../models/LifecycleSend')).LifecycleSend,
    gate: await import('../../../middleware/planGate'),
    payers: await import('../payers'),
    entitlements: await import('../entitlements'),
    session: await import('../sessionGate'),
    usage: await import('../../usage'),
    badge: await import('../../whiteLabel/badge'),
    activity: await import('../../lifecycle/activity'),
    pass: await import('../trialPass'),
  };
}
type M = Awaited<ReturnType<typeof load>>;

interface Out { status: number; body?: { code?: string; message?: string }; next: boolean }
async function run(mw: (req: Request, res: Response, next: () => void) => Promise<void>, userId: Id, params: Record<string, string> = {}, body: Record<string, unknown> = {}): Promise<Out> {
  const out: Out = { status: 200, next: false };
  const res = { status(s: number) { out.status = s; return res; }, json(b: Out['body']) { out.body = b; return res; } } as unknown as Response;
  await mw({ user: { userId: String(userId), email: 'x@cue.check' }, params, body } as unknown as Request, res, () => { out.next = true; });
  return out;
}
const refused = (o: Out) => o.status === 402 && o.body?.code === 'read-only' && !o.next;
const allowed = (o: Out) => o.next && o.status === 200;

async function person(m: M, name: string, over: Record<string, unknown>): Promise<{ id: Id; email: string }> {
  const email = `${name}-${Date.now()}@cue.check`;
  const u = await m.User.create({ name, email, provider: 'local', emailVerified: true, ...over });
  return { id: u._id as Id, email };
}

/** A workspace with its show, take, edit, clip, session, post and social account. */
async function home(m: M, owner: Id, member: Id) {
  const ws = oid(); const show = oid(); const rec = oid(); const edit = oid(); const clip = oid(); const ses = oid(); const post = oid(); const acc = oid();
  await m.Workspace.collection.insertOne({ _id: ws, name: 'W', ownerId: owner, members: [{ userId: owner, role: 'owner', joinedAt: new Date() }, { userId: member, role: 'editor', joinedAt: new Date() }] });
  await m.Project.collection.insertOne({ _id: show, userId: owner, workspaceId: ws, name: 'Show' });
  await m.Recording.collection.insertOne({ _id: rec, projectId: show, deletedAt: null });
  await m.Edit.collection.insertOne({ _id: edit, projectId: show });
  await m.Clip.collection.insertOne({ _id: clip, projectId: show, userId: member, recordingId: rec, startSec: 0, endSec: 30, detectorVersion: 'check' });
  await m.Session.collection.insertOne({ _id: ses, userId: owner, projectId: show, name: 'S', shareToken: String(ses) });
  await m.SocialPost.collection.insertOne({ _id: post, workspaceId: ws });
  await m.SocialAccount.collection.insertOne({ _id: acc, workspaceId: ws, platform: 'youtube', externalId: String(acc) });
  return { ws, show, rec, edit, clip, ses, post, acc };
}

/**
 * POST /api/quotes as wired in routes/quoteRoutes.ts (the gate right after protect): a quote card on a take in a
 * read-only workspace is refused 402 'read-only', on a paid one it goes on (tracker ux-bulk-quick-wins: Make all).
 */
async function quoteCardGate(member: Id, paidRec: Id, endedRec: Id): Promise<void> {
  const { default: router } = await import('../../../routes/quoteRoutes');
  type Layer = { route?: { path: string; methods: Record<string, boolean>; stack: Array<{ handle: (req: Request, res: Response, next: () => void) => Promise<void> }> } };
  const layer = (router.stack as unknown as Layer[]).find((l) => l.route?.path === '/' && l.route.methods.post);
  const gate = layer?.route?.stack[1]?.handle;
  check(Boolean(gate), 'POST /api/quotes has a gate after protect');
  if (!gate) return;
  const ended = await run(gate, member, {}, { recordingId: String(endedRec) });
  check(refused(ended), 'a quote card on a read-only take is refused (402 read-only)', ended);
  check(allowed(await run(gate, member, {}, { recordingId: String(paidRec) })), 'a quote card on a paid take goes on');
  const none = await run(gate, member, {}, { recordingId: String(oid()) });
  check(none.status === 404 && !none.next, 'a quote card on an unknown take is refused (404)', none);
}

async function resourceGates(m: M): Promise<void> {
  const paid = await person(m, 'paid', { trialEndsAt: new Date(Date.now() - 40 * DAY), billing: { status: 'active', plan: 'business', subscriptionId: 'sub_p' } });
  const ended = await person(m, 'ended', { trialEndsAt: new Date(Date.now() - DAY) });
  const member = await person(m, 'member', { trialEndsAt: new Date(Date.now() - DAY) });
  const P = await home(m, paid.id, member.id);
  const X = await home(m, ended.id, member.id);
  const { requireActive, requireFeature } = m.gate;
  const { PAYER } = m.payers;
  for (const current of [P.ws, X.ws]) {
    await m.User.updateOne({ _id: member.id }, { $set: { currentWorkspaceId: current } });
    const where = current === P.ws ? 'switched to the paid workspace' : 'switched to the ended workspace';
    const cases: Array<[string, (r: typeof P) => Promise<Out>]> = [
      ['export of an edit', (r) => run(requireActive('export', PAYER.editParam), member.id, { id: String(r.edit) })],
      ['AI on a recording', (r) => run(requireActive('ai', PAYER.recordingParam), member.id, { id: String(r.rec) })],
      ['clip detection by body', (r) => run(requireActive('ai', PAYER.recordingBody), member.id, {}, { recordingId: String(r.rec) })],
      ['clip render', (r) => run(requireActive('export', PAYER.clipParam), member.id, { id: String(r.clip) })],
      ['session invite', (r) => run(requireActive('invite', PAYER.sessionParam), member.id, { id: String(r.ses) })],
      ['workspace invite', (r) => run(requireActive('invite', PAYER.workspaceParam), member.id, { id: String(r.ws) })],
      ['post retry', (r) => run(requireActive('publish', PAYER.postParam), member.id, { id: String(r.post) })],
    ];
    for (const [what, call] of cases) {
      check(allowed(await call(P)), `${where}: ${what} in the paid workspace is allowed`);
      check(refused(await call(X)), `${where}: ${what} in the ended workspace is refused`);
    }
    const auto = (r: typeof P) => run(requireFeature('autopilot', PAYER.socialAccountParam, () => true), member.id, { id: String(r.acc) });
    check(allowed(await auto(P)) && (await auto(X)).status === 402, `${where}: autopilot follows the social account's workspace`);
    const web = (r: typeof P) => run(requireFeature('webinars', PAYER.sessionIdParam), member.id, { sessionId: String(r.ses) });
    check(allowed(await web(P)) && (await web(X)).status === 402, `${where}: webinars follow the session's payer`);
    const post = await run(requireActive('publish', PAYER.targetWorkspace), member.id);
    check(current === P.ws ? allowed(post) : refused(post), `${where}: a new post follows the workspace it lands in`);
  }
  check(refused(await run(requireActive('schedule', PAYER.self), ended.id)) && allowed(await run(requireActive('schedule', PAYER.self), paid.id)), 'a new session follows the caller');
  await quoteCardGate(member.id, P.rec, X.rec);
  // Fail closed: no resource, or no account that pays for it, is never let through.
  const unknown = await run(requireActive('export', PAYER.editParam), member.id, { id: String(oid()) });
  check(unknown.status === 404 && !unknown.next, 'an unknown resource is refused (404), never let through', unknown);
  const orphanWs = oid(); const orphanShow = oid(); const orphanEdit = oid(); const orphanAcc = oid();
  await m.Workspace.collection.insertOne({ _id: orphanWs, name: 'No owner', members: [{ userId: member.id, role: 'editor', joinedAt: new Date() }] });
  await m.Project.collection.insertOne({ _id: orphanShow, userId: member.id, workspaceId: orphanWs, name: 'Orphan' });
  await m.Edit.collection.insertOne({ _id: orphanEdit, projectId: orphanShow });
  await m.SocialAccount.collection.insertOne({ _id: orphanAcc, workspaceId: orphanWs, platform: 'youtube', externalId: String(orphanAcc) });
  const orphan = await run(requireActive('export', PAYER.editParam), member.id, { id: String(orphanEdit) });
  check(orphan.status === 404 && !orphan.next, 'a show whose workspace has no owner: refused (no payer)', orphan);
  const orphanAuto = await run(requireFeature('autopilot', PAYER.socialAccountParam, () => true), member.id, { id: String(orphanAcc) });
  check(!orphanAuto.next, 'autopilot on an account whose workspace has no owner: refused', orphanAuto);
  check(!(await m.entitlements.autopilotAllowed(null)) && !(await m.entitlements.autopilotAllowed(undefined)), 'background autopilot without a payer never runs');
  check(await m.entitlements.autopilotAllowed(String(paid.id)) && !(await m.entitlements.autopilotAllowed(String(ended.id))), 'background autopilot follows the payer');
  check(await m.badge.clipWatermarked(orphanShow, member.id), 'a clip of a show without a payer is marked');
  check((await m.session.refuseForSession({}, 'record'))?.code === 'read-only', 'a session without a host or show records nothing');

  // Sessions: the show's payer, never the guest.
  // A guest's own trial ended long ago; the gate never reads it (it asks the show's payer).
  await person(m, 'guest', { trialEndsAt: new Date(Date.now() - 30 * DAY) });
  const sesP = await m.Session.findById(P.ses).lean<{ userId: Id; projectId: Id }>();
  const sesX = await m.Session.findById(X.ses).lean<{ userId: Id; projectId: Id }>();
  check((await m.session.refuseForSession(sesP!, 'record')) === null, 'a guest with an ended trial records in a paid show (the gate asks the show\'s payer)');
  check((await m.session.refuseForSession(sesX!, 'record'))?.code === 'read-only' && (await m.session.refuseForSession(sesX!, 'live'))?.code === 'read-only', 'nobody records or goes live in a read-only show');

  // Usage words, the clip label.
  check(/read-only|trial has ended/.test(await m.usage.refuseStream(String(ended.id)) ?? ''), 'go live on a read-only account: the read-only words');
  check(/trial has ended/.test(await m.usage.refuseAi(String(ended.id), 60) ?? ''), 'AI on a read-only account: the read-only words');
  check(/trial has ended/.test(await m.usage.refuseStorage(String(ended.id), 10) ?? ''), 'uploads on a read-only account: the read-only words');
  check(await m.badge.clipWatermarked(X.show, member.id) && !(await m.badge.clipWatermarked(P.show, member.id)), 'the clip label follows the show\'s payer');
}

async function trialUsage(m: M): Promise<void> {
  const t = await person(m, 'trialist', { trialEndsAt: new Date(Date.now() + 10 * DAY) });
  const { Usage } = await import('../../../models/Usage');
  const now = new Date();
  await Usage.collection.insertOne({ userId: t.id, period: m.usage.period(), streamSeconds: 2 * 3600, aiSeconds: 0 });
  const r = await m.usage.usageReport(String(t.id));
  check(r.plan.id === 'trial' && r.stream.usedSeconds === 2 * 3600 && r.stream.limitSeconds === 3 * 3600, 'trial usage: the trial caps', r);
  check((await m.usage.refuseStream(String(t.id))) === null, 'trial with hours left goes live');
  await Usage.collection.updateOne({ userId: t.id, period: m.usage.period() }, { $set: { streamSeconds: 3 * 3600 } });
  check(/trial's 3 live hours/.test(await m.usage.refuseStream(String(t.id)) ?? ''), 'trial live hours used: says so');
}

async function migration(m: M): Promise<void> {
  const old = await person(m, 'old', {});
  m.activity.noteActive(old.id);
  await new Promise((r) => setTimeout(r, 300));
  const u = await m.User.findById(old.id).select('trialEndsAt').lean<{ trialEndsAt?: Date }>();
  const left = (u?.trialEndsAt?.getTime() ?? 0) - Date.now();
  check(left > 13.9 * DAY && left <= 14 * DAY, 'an older account\'s 14-day trial starts at its first sign-in', u);
}

async function emails(m: M): Promise<void> {
  const now = new Date();
  const s = await person(m, 'start', { trialEndsAt: new Date(now.getTime() + 14 * DAY - 60_000) });
  const three = await person(m, 'three', { trialEndsAt: new Date(now.getTime() + 2.5 * DAY) });
  const tom = await person(m, 'tom', { trialEndsAt: new Date(now.getTime() + 0.5 * DAY) });
  const done = await person(m, 'done', { trialEndsAt: new Date(now.getTime() - 0.2 * DAY) });
  const payer = await person(m, 'payer', { trialEndsAt: new Date(now.getTime() + 2.5 * DAY), billing: { status: 'active', plan: 'pro', subscriptionId: 'sub_x' } });
  await m.pass.trialPass(now);
  await m.pass.trialPass(now);
  check(mails(s.email, 'trial_started').length === 1, 'trial started, once');
  check(mails(three.email, 'trial_three_days').length === 1, '3 days left, once');
  check(mails(tom.email, 'trial_ends_tomorrow').length === 1, 'ends tomorrow, once');
  check(mails(done.email, 'trial_ended').length === 1, 'ended: read-only, once');
  check(mails(payer.email).length === 0, 'a paying account gets no trial email');

  // Cleanup after 90 days: a warning first, the Trash 7 days after it.
  const gone = await person(m, 'gone', { trialEndsAt: new Date(now.getTime() - 91 * DAY) });
  const show = oid(); const rec = oid();
  await m.Project.collection.insertOne({ _id: show, userId: gone.id, name: 'Mine', recordings: [rec] });
  await m.Recording.collection.insertOne({ _id: rec, projectId: show, deletedAt: null });
  await m.pass.trialPass(now);
  const after1 = await m.Recording.findById(rec).select('deletedAt').lean<{ deletedAt?: Date | null }>();
  check(mails(gone.email, 'readonly_cleanup_warning').length === 1 && !after1?.deletedAt, 'cleanup: warned first, nothing moved');
  await m.LifecycleSend.updateOne({ userId: gone.id, kind: 'readonly_cleanup_warning' }, { $set: { sentAt: new Date(now.getTime() - 8 * DAY) } });
  await m.pass.trialPass(now);
  const after2 = await m.Recording.findById(rec).select('deletedAt').lean<{ deletedAt?: Date | null }>();
  check(Boolean(after2?.deletedAt), 'cleanup: 7 days after the warning the recording is in the Trash');
}

async function main(): Promise<void> {
  await openCheckDb('entitlement');
  const m = await load();
  try {
    await resourceGates(m);
    await trialUsage(m);
    await migration(m);
    await emails(m);
  } finally {
    await closeCheckDb();
    fs.rmSync(OUTBOX, { recursive: true, force: true });
  }
  process.stdout.write(`entitlement-db: ${passed} passed, ${failed} failed\n`);
  process.exit(failed ? 1 : 0);
}

main().catch((e: unknown) => { process.stdout.write(`entitlement-db crashed: ${(e as Error).stack ?? String(e)}\n`); process.exit(1); });
