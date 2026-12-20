/**
 * "Approval required before posting" against a real local Mongo and its own
 * Redis (services/approvals/postGate.ts, kind 'post' in services/approvals/):
 * who needs an approval (editors' posts and every autopilot post; not an
 * owner's or admin's own), the hold and the request, that only owners and
 * admins (or the people named) decide, that one approval releases the post,
 * that "request changes" keeps it held, that runPost holds a post made before
 * the rule, that turning the rule off releases held posts, and that removing
 * a post removes its approval.
 *
 *   run:   npx tsx src/services/approvals/__checks__/post-approval-db.check.ts
 *   needs: CHECK_MONGO_URI (its own database) and REDIS_HOST/REDIS_PORT of a throwaway redis-server.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const outbox = fs.mkdtempSync(path.join(os.tmpdir(), 'cue-post-approval-outbox-'));
process.env.EMAIL_MODE = 'outbox';
process.env.EMAIL_OUTBOX_DIR = outbox;
process.env.SOCIAL_QUEUE_PREFIX = `chk-postappr-${process.pid}`;
// No queue worker here: a released post must stay as the check left it (no upload turn runs).
process.env.PROCESS_ROLE = 'api';

import dotenv from 'dotenv';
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
async function refusal(p: Promise<unknown>): Promise<number | null> {
  try { await p; return null; } catch (e) { return (e as { status?: number }).status ?? 500; }
}
const settle = () => new Promise((r) => setTimeout(r, 300));
type Id = mongoose.Types.ObjectId;

type Ctx = { ws: Id; show: Id; own: string; adm: string; ed: string; ed2: string };
let ctx: () => Ctx;
const yt = (title: string) => ({ title, description: '', madeForKids: false, privacy: 'private' });

/** Security review 2026-12-20: an approval is of exact content; edits, failed-post edits and retries go back for approval. */
async function contentBound(c: Ctx, takeId: string): Promise<void> {
  const { Clip } = await import('../../../models/Clip');
  const { SocialPost } = await import('../../../models/SocialPost');
  const { Approval } = await import('../../../models/Approval');
  const posts = await import('../../social/posts');
  const gate = await import('../postGate');
  const flow = await import('../flow');
  const made = await Clip.collection.insertOne({ recordingId: new mongoose.Types.ObjectId(takeId), projectId: c.show, userId: new mongoose.Types.ObjectId(c.own), startSec: 0, endSec: 20, status: 'ready', s3Key: 'uploads/clips/check.mp4', size: 1000, title: 'Check clip' });
  const clip = { _id: made.insertedId };
  const mkPost = (status = 'scheduled') => SocialPost.create({
    workspaceId: c.ws, userId: c.ed, accountId: new mongoose.Types.ObjectId(), platform: 'youtube', accountName: 'Chan', projectId: c.show, recordingId: takeId,
    source: { kind: 'clip', id: clip._id, name: 'Check clip' }, youtube: yt('First words'), status,
  });
  const approve = async (postId: unknown) => { await gate.holdNewPosts([(await SocialPost.findById(postId))!], []); await flow.decideApproval(c.own, 'post', String(postId), { decision: 'approved' }); };
  const held = async (postId: unknown) => (await SocialPost.findById(postId).lean<{ hold?: string }>())?.hold === 'approval';

  const a = await mkPost();
  await approve(a._id);
  check(!(await held(a._id)), 'approved post released');
  await posts.editPost(c.ed, String(a._id), { fields: yt('Changed after approval') });
  check(await held(a._id), 'an edit after approval goes back to waiting');
  check((await Approval.findOne({ kind: 'post', targetId: a._id }).lean<{ status: string }>())?.status === 'in_review', 'with a fresh round');

  const b = await mkPost();
  await approve(b._id);
  await SocialPost.updateOne({ _id: b._id }, { $set: { 'youtube.title': 'Changed behind the approval' } });
  check((await gate.postGate((await SocialPost.findById(b._id))!)) === 'hold', 'a changed hash at send time is refused');
  check(await held(b._id), 'and held for a fresh approval');

  const f = await mkPost();
  await approve(f._id);
  await SocialPost.updateOne({ _id: f._id }, { $set: { status: 'failed', error: 'refused' }, $unset: { hold: 1 } });
  await posts.editPost(c.ed, String(f._id), { fields: yt('Fixed the failed one') });
  check((await Approval.findOne({ kind: 'post', targetId: f._id }).lean<{ status: string }>())?.status === 'in_review', 'an edit of a failed post needs approval');
  await posts.retryPost(c.ed, String(f._id));
  check(await held(f._id), 'Try again after that edit is held, not sent');

  const g = await mkPost('failed');
  await posts.retryPost(c.ed2, String(g._id));
  check(await held(g._id), "an editor's Try again needs approval");
  const h = await SocialPost.create({ workspaceId: c.ws, userId: c.own, accountId: new mongoose.Types.ObjectId(), platform: 'youtube', accountName: 'Chan', projectId: c.show, recordingId: takeId, source: { kind: 'clip', id: clip._id, name: 'Check clip' }, youtube: yt('Owner post'), status: 'failed' });
  await posts.retryPost(c.ed, String(h._id));
  check(await held(h._id), "an editor retrying the owner's post needs approval (the retrier counts)");
  await posts.editPost(c.adm, String(a._id), { fields: yt('Admin fixes the editor post') });
  check(await held(a._id), "an admin's edit of an editor's post still needs someone's approval (maker counts)");

  // Media identity: a clip re-rendered (another range or file) after approval no longer matches.
  const m = await mkPost();
  await approve(m._id);
  await Clip.collection.updateOne({ _id: clip._id }, { $set: { adjustedStartSec: 3, s3Key: 'uploads/clips/check-v2.mp4' } });
  check((await gate.postGate((await SocialPost.findById(m._id))!)) === 'hold', 'a clip re-rendered after approval is held again');

  // Claim-time check: an edit landing between the gate and the claim is caught after the claim.
  const r = await mkPost();
  await approve(r._id);
  await SocialPost.updateOne({ _id: r._id }, { $set: { status: 'uploading', 'youtube.title': 'Slipped in before the claim' } });
  const claimedDoc = (await SocialPost.findById(r._id))!;
  check(!(await gate.claimStillApproved(claimedDoc)), 'a claimed post whose content changed is not uploaded');
  const back = await SocialPost.findById(r._id).lean<{ status: string; hold?: string }>();
  check(back?.status === 'waiting' && back.hold === 'approval', 'and is put back on hold', back);
  await SocialPost.updateOne({ _id: r._id }, { $set: { status: 'uploading' }, $unset: { hold: 1 } });
  check((await refusal(posts.editPost(c.ed, String(r._id), { fields: yt('During upload') }))) === 409, 'a post the worker claimed cannot be edited');
  await Clip.deleteMany({ _id: clip._id });
}

async function main(): Promise<void> {
  await openCheckDb('post-approval');
  const User = (await import('../../../models/User')).default;
  const { Workspace } = await import('../../../models/Workspace');
  const { Project, Recording } = await import('../../../models/Project');
  const { Approval } = await import('../../../models/Approval');
  const { SocialPost } = await import('../../../models/SocialPost');
  const { Notification } = await import('../../../models/Notification');
  await Promise.all([Approval.init(), SocialPost.init(), Workspace.init()]);
  const gate = await import('../postGate');
  const flow = await import('../flow');
  const { runPost } = await import('../../social/runPost');
  const { setTeamRules } = await import('../../teamRules');
  const mk = (name: string, email: string) => User.create({ name, email, provider: 'local', emailVerified: true });
  const [own, adm, ed, ed2] = await Promise.all([mk('Owen Post', 'owen.pa@example.test'), mk('Ada Post', 'ada.pa@example.test'), mk('Eve Post', 'eve.pa@example.test'), mk('Ezra Post', 'ezra.pa@example.test')]);
  const id = (u: { _id: unknown }) => String(u._id);
  const now = new Date();
  const ws = await Workspace.create({ name: 'Post team', ownerId: own._id, members: [{ userId: own._id, role: 'owner', joinedAt: now }, { userId: adm._id, role: 'admin', joinedAt: now }, { userId: ed._id, role: 'editor', joinedAt: now }, { userId: ed2._id, role: 'editor', joinedAt: now }] });
  const show = await Project.create({ userId: own._id, workspaceId: ws._id, name: 'Post show' });
  const take = await Recording.create({ projectId: show._id, name: 'Take', duration: 10, status: 'ready' });
  ctx = () => ({ ws: ws._id as Id, show: show._id as Id, own: id(own), adm: id(adm), ed: id(ed), ed2: id(ed2) });
  const post = (userId: Id, extra: Record<string, unknown> = {}) => SocialPost.create({
    workspaceId: ws._id, userId, accountId: new mongoose.Types.ObjectId(), platform: 'youtube', accountName: 'Chan', projectId: show._id, recordingId: take._id,
    source: { kind: 'clip', id: new mongoose.Types.ObjectId(), name: 'Best bit' }, status: 'scheduled', ...extra,
  });
  try {
    const rules = await import('../target');
    let r = await rules.workspaceRules(ws._id as Id);
    const p1 = await post(ed._id as Id);
    check(!gate.needsApproval(r, p1), 'rule off: nothing needs approval');
    const wsLean = { ...(ws.toObject() as unknown as Parameters<typeof setTeamRules>[0]) };
    await setTeamRules(wsLean, 'owner', id(own), { requirePostApproval: true });
    r = await rules.workspaceRules(ws._id as Id);
    check(gate.needsApproval(r, p1), "an editor's post needs approval");
    const p2 = await post(own._id as Id);
    const p3 = await post(adm._id as Id, { publisher: { draftId: new mongoose.Types.ObjectId(), auto: true } });
    check(!gate.needsApproval(r, p2), "the owner's own post does not");
    check(gate.needsApproval(r, p3), 'an autopilot post does, even set up by an admin');

    const held = await gate.holdNewPosts([p1, p2], []);
    check(held.length === 1 && held[0] === String(p1._id), 'only the editor post is held', held);
    let row = await Approval.findOne({ kind: 'post', targetId: p1._id }).lean<{ status: string; anyOne?: boolean; round: number }>();
    check(row?.status === 'in_review' && row.anyOne === true && row.round === 1, 'a request is open (any one approval)', row);
    check((await SocialPost.findById(p1._id).lean<{ hold?: string; status: string }>())?.hold === 'approval', 'the post is held');
    await settle();
    check(await Notification.countDocuments({ userId: { $in: [own._id, adm._id] }, kind: 'approval_request' }) === 2, 'owner and admin are asked');
    check(await Notification.countDocuments({ userId: ed._id, kind: 'approval_request' }) === 0, 'the maker is not told about their own request');

    check((await refusal(flow.decideApproval(id(ed2), 'post', String(p1._id), { decision: 'approved' }))) === 403, 'another editor (not named) cannot approve');
    check((await refusal(flow.decideApproval(id(ed), 'post', String(p1._id), { decision: 'approved' }))) === 403, 'the maker cannot approve');
    await flow.decideApproval(id(adm), 'post', String(p1._id), { decision: 'changes_requested', note: 'Fix the title' });
    check((await gate.postGate((await SocialPost.findById(p1._id))!)) === 'hold', 'changes requested keeps it held');
    row = await Approval.findOne({ kind: 'post', targetId: p1._id }).lean();
    check(row?.status === 'changes_requested' && row.round === 1, 'no new round until the post changes', row);
    await gate.holdForApproval(p1, r, [id(ed2)], true);
    check((await refusal(flow.decideApproval(id(ed), 'post', String(p1._id), { decision: 'approved' }))) === 403, 'still not the maker');
    await flow.decideApproval(id(ed2), 'post', String(p1._id), { decision: 'approved' });
    const after = await SocialPost.findById(p1._id).lean<{ hold?: string; status: string }>();
    check(!after?.hold && after?.status === 'scheduled', 'one approval (named editor) releases it', after);
    check((await gate.postGate((await SocialPost.findById(p1._id))!)) === 'go', 'approved posts go at send time');

    const p4 = await post(ed._id as Id);
    await runPost(String(p4._id));
    check((await SocialPost.findById(p4._id).lean<{ hold?: string }>())?.hold === 'approval', 'runPost holds a post made before the rule');
    check(await runPost(String(p4._id)) === null, 'a held post does nothing on its turn');
    await flow.decideApproval(id(own), 'post', String(p4._id), { decision: 'approved' });
    check(!(await SocialPost.findById(p4._id).lean<{ hold?: string }>())?.hold, 'the owner approves unnamed');

    const p5 = await post(ed._id as Id);
    await gate.holdNewPosts([p5], []);
    await setTeamRules({ ...wsLean, settings: { requirePostApproval: true } } as Parameters<typeof setTeamRules>[0], 'admin', id(adm), { requirePostApproval: false });
    check(!(await SocialPost.findById(p5._id).lean<{ hold?: string }>())?.hold, 'turning the rule off releases held posts');
    await gate.dropPostApprovals([p5._id]);
    check(!(await Approval.exists({ kind: 'post', targetId: p5._id })), 'a removed post loses its approval');
    check((await refusal(flow.loadFor(id(ed), 'post', String(new mongoose.Types.ObjectId())))) === 404, 'an unknown post is 404');
    await setTeamRules({ ...wsLean, settings: {} } as Parameters<typeof setTeamRules>[0], 'owner', id(own), { requirePostApproval: true });
    await contentBound(ctx(), String(take._id));
  } finally {
    await Promise.all([
      Approval.deleteMany({ workspaceId: ws._id }), SocialPost.deleteMany({ workspaceId: ws._id }), Notification.deleteMany({}),
      Recording.deleteMany({ projectId: show._id }), Project.deleteMany({ _id: show._id }), Workspace.deleteMany({}), User.deleteMany({ email: /\.pa@example\.test$/ }),
    ]);
    const { socialPublishQueue } = await import('../../../queues/socialPublishQueue');
    await socialPublishQueue.obliterate({ force: true }).catch(() => undefined);
    await socialPublishQueue.close().catch(() => undefined);
    fs.rmSync(outbox, { recursive: true, force: true });
    await closeCheckDb();
  }
  process.stdout.write(`${passed} passed, ${failed} failed\n`);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => { process.stdout.write(`FAIL crashed ${(e as Error).stack}\n`); process.exit(1); });
