/**
 * The Publisher worker against a real local Mongo and real Bull queues, with
 * a fake YouTube adapter (no network) and no AI key (rule-based words):
 * off by default; a run from the queue drafts the best clips per account
 * under its daily cap and outside quiet hours; autopilot approves only above
 * its bar; a clip already posted by hand, or rejected, is never drafted for
 * that account again; a second run adds nothing; approve with edited words
 * (and a clip without a file: its render starts and the post follows when it
 * is made); viewers cannot change anything; Pause all holds a due post at
 * send time and stops drafting, Resume gives it a new time; autopilot turned
 * off, or the approver removed from the workspace, stops the post at send
 * time; Try again sends it as a person's choice; an approved draft whose
 * post was never made (restart) is posted exactly once; deleting the
 * account, recording or person removes the Publisher's rows.
 *
 *   run:   npx tsx src/services/publisher/__checks__/publisher-db.check.ts
 *   needs: a local mongod (CHECK_MONGO_URI's server, default localhost:27017;
 *          a database of its own, dropped at the end). Starts its own
 *          throwaway redis-server on a free port (falls back to the
 *          configured Redis with a throwaway queue prefix). Throwaway users
 *          on example.test; removes everything it made.
 */
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import net from 'node:net';
import { checkDbUri, closeCheckDb, openCheckDb } from '../../../utils/__checks__/checkDb';

let failed = 0;
let passed = 0;
function check(ok: boolean, name: string, detail?: unknown): void {
  if (ok) { passed++; return; }
  failed++;
  process.stdout.write(`FAIL ${name}${detail === undefined ? '' : ` ${JSON.stringify(detail)}`}\n`);
}

const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function until(fn: () => Promise<boolean>, ms = 12_000): Promise<boolean> {
  const end = Date.now() + ms;
  while (Date.now() < end) { if (await fn()) return true; await pause(150); }
  return false;
}

async function freePort(): Promise<number> {
  return new Promise((resolve) => {
    const srv = net.createServer();
    srv.listen(0, () => { const port = (srv.address() as net.AddressInfo).port; srv.close(() => resolve(port)); });
  });
}

async function throwawayRedis(): Promise<ChildProcess | null> {
  if (spawnSync('redis-server', ['--version']).status !== 0) {
    process.stdout.write('note: redis-server not installed; using the configured Redis with a throwaway queue prefix\n');
    return null;
  }
  const port = await freePort();
  const child = spawn('redis-server', ['--port', String(port), '--save', '', '--appendonly', 'no'], { stdio: 'ignore' });
  process.env.REDIS_HOST = '127.0.0.1';
  process.env.REDIS_PORT = String(port);
  await until(async () => new Promise<boolean>((r) => { const s = net.connect(port, '127.0.0.1', () => { s.end(); r(true); }); s.on('error', () => r(false)); }), 5000);
  return child;
}

// Its own database: recoverPublisherDrafts re-delivers every approved draft in the
// database, so on a shared one it posted another run's drafts through this run's queue.
process.env.MONGODB_URI = checkDbUri('publisher');
process.env.JWT_SECRET ??= 'check-only-secret';
process.env.JWT_REFRESH_SECRET ??= 'check-only-refresh-secret';
process.env.SOCIAL_TOKEN_SECRET = 'check-only-social-token-secret-0123456789';
process.env.YOUTUBE_CLIENT_ID = 'check-client';
process.env.YOUTUBE_CLIENT_SECRET = 'check-secret';
process.env.SOCIAL_QUEUE_PREFIX = `cue-pub-check-${process.pid}`;
process.env.ANTHROPIC_API_KEY = '';
process.env.EMAIL_MODE = 'outbox';

import mongoose from 'mongoose';
import type { ISocialPost } from '../../../models/SocialPost';

type Id = mongoose.Types.ObjectId;
interface Ctx { owner: string; viewer: string; editor: string; wsId: Id; recId: Id; showId: Id; accA: string; accB: string; clips: Record<string, string> }

const TZ = 'Asia/Tokyo';
const sent = new Map<string, number>();
const soon = (ms: number) => new Date(Date.now() + ms).toISOString();
const statusOf = async (code: () => Promise<unknown>): Promise<number> => code().then(() => 0, (e: { status?: number }) => e.status ?? 500);

async function installFakeYoutube(): Promise<void> {
  const { platforms } = await import('../../social/platformRegistry');
  const { SocialPost } = await import('../../../models/SocialPost');
  const real = platforms.require('youtube');
  platforms.register({
    ...real,
    upload: async (post: ISocialPost) => {
      const id = String(post._id);
      sent.set(id, (sent.get(id) ?? 0) + 1);
      await SocialPost.updateOne({ _id: post._id }, { $set: { status: 'published', url: `https://fake.test/${id}`, publishedAt: new Date() } });
    },
    poll: async () => ({ state: 'published' }),
  });
}

interface DraftRow { _id: Id; clipId: Id; status: string; auto: boolean; proposedAt?: Date | null; postId?: Id; fields: Record<string, unknown> }

async function draftsOf(accountId: string): Promise<DraftRow[]> {
  const { PublisherDraft } = await import('../../../models/PublisherDraft');
  return PublisherDraft.find({ accountId }).sort({ score: -1 }).lean<DraftRow[]>();
}

async function offAndRoles(ctx: Ctx): Promise<void> {
  const { runForRecording } = await import('../run');
  const settings = await import('../settings');
  const fresh = await settings.publisherView(ctx.owner);
  check(fresh.enabled && fresh.accounts.every((a) => a.mode === 'drafts'), 'approve first by default: on, every account drafts for approval', fresh);
  await settings.saveSettings(ctx.owner, { enabled: false });
  check((await runForRecording(String(ctx.recId), null)) === null, 'turned off, the Publisher drafts nothing');
  const view = await settings.publisherView(ctx.viewer);
  check(!view.canEdit && view.accounts.length === 2 && view.unavailable.length === 0, 'a viewer reads it; every publish platform has an adapter, so none is listed as not available', view.unavailable);
  const yt = view.platforms.find((p) => p.id === 'youtube');
  check(view.platforms.length >= 6 && (yt?.state === 'ready' || yt?.state === 'not-set-up') && view.platforms.every((p) => p.state === 'ready' || p.state === 'not-set-up'), 'every publish platform is listed with Connect or Coming soon state for the screen', view.platforms);
  check(await statusOf(() => settings.saveSettings(ctx.viewer, { enabled: true })) === 403, 'a viewer cannot turn it on');
  check(await statusOf(() => settings.saveAccount(ctx.viewer, ctx.accB, { mode: 'auto' })) === 403, 'a viewer cannot turn on autopilot');
}

async function setUp(ctx: Ctx): Promise<void> {
  const settings = await import('../settings');
  const sched = await import('../../social/postingSchedule');
  const slots = [0, 1, 2, 3, 4, 5, 6].flatMap((day) => [{ day, minute: 9 * 60 }, { day, minute: 12 * 60 }, { day, minute: 23 * 60 + 30 }]);
  await sched.saveSchedule(ctx.owner, { timeZone: TZ, slots });
  await settings.saveSettings(ctx.owner, { enabled: true });
  await settings.saveAccount(ctx.owner, ctx.accA, { mode: 'drafts', dailyCap: 1, weeklyCap: 5 });
  check(await statusOf(() => settings.saveAccount(ctx.owner, ctx.accB, { mode: 'auto', autoThreshold: 90 })) === 400, 'autopilot needs its warning accepted (acknowledge)');
  const v = await settings.saveAccount(ctx.owner, ctx.accB, { mode: 'auto', autoThreshold: 90, dailyCap: 1, weeklyCap: 5, acknowledge: true });
  check(settings.accountSettings({ accounts: [{ ...settings.ACCOUNT_DEFAULTS, accountId: new mongoose.Types.ObjectId(ctx.accB), mode: 'auto' }] }, ctx.accB).mode === 'drafts', 'a stored autopilot without the accepted warning counts as drafts');
  check(v.enabled && v.accounts.find((a) => a.accountId === ctx.accB)?.mode === 'auto', 'autopilot on for account B by someone who may publish with it', v.accounts);
  check(v.draftThreshold === 60 && v.quietHours.on && v.quietHours.startMinute === 1320 && v.quietHours.endMinute === 480, 'defaults: draft at 60+, quiet hours 22:00-8:00', v);
}

async function firstRun(ctx: Ctx): Promise<void> {
  const q = await import('../../../queues/publisherQueue');
  const { PublisherSettings } = await import('../../../models/PublisherSettings');
  const { zonedParts } = await import('../../social/zonedTime');
  await q.addPublisherRun(String(ctx.recId));
  check(await until(async () => Boolean((await PublisherSettings.findOne({ workspaceId: ctx.wsId }).lean<{ lastRun?: unknown }>())?.lastRun)), 'a run queued for the recording finishes');
  const a = await draftsOf(ctx.accA);
  const b = await draftsOf(ctx.accB);
  const idsA = a.map((d) => String(d.clipId));
  check(a.length === 3 && !idsA.includes(ctx.clips.c75) && !idsA.includes(ctx.clips.c40), 'A: the best 3 clips above 60, not the one already posted by hand, not the one under the bar', idsA);
  check(b.length === 3 && !b.some((d) => String(d.clipId) === ctx.clips.c40), 'B: the best 3 clips above 60', b.map((d) => String(d.clipId)));
  const local = a.map((d) => zonedParts((d.proposedAt as Date).getTime(), TZ));
  check(local.every((l) => l.hour === 9 || l.hour === 12) && new Set(local.map((l) => `${l.month}-${l.day}`)).size === 3, 'A: one a day (cap 1), never in quiet hours (23:30 skipped)', local);
  const auto = b.filter((d) => d.status === 'queued');
  check(auto.length === 1 && String(auto[0].clipId) === ctx.clips.c95 && auto[0].auto, 'B: autopilot approved only the clip at or above its bar of 90', b.map((d) => [d.status, d.auto]));
  check(b.filter((d) => d.status === 'pending').length === 2, 'B: the others wait for approval');
  check(a.every((d) => d.status === 'pending'), 'A (drafts mode): nothing approved by itself');
}

async function noRepost(ctx: Ctx): Promise<void> {
  const { runForRecording } = await import('../run');
  const { PublisherLog } = await import('../../../models/PublisherLog');
  const before = (await draftsOf(ctx.accA)).length + (await draftsOf(ctx.accB)).length;
  const again = await runForRecording(String(ctx.recId), null);
  const after = (await draftsOf(ctx.accA)).length + (await draftsOf(ctx.accB)).length;
  check(again?.drafted === 0 && before === after, 'a second run drafts nothing new', { again, before, after });
  check((await PublisherLog.countDocuments({ workspaceId: ctx.wsId, kind: 'skip', message: /never goes to the same account twice/ })) > 0, 'the log says why: never the same clip to the same account twice');
  check((await PublisherLog.countDocuments({ workspaceId: ctx.wsId, kind: 'draft', message: /Why this clip: .*Why this time: / })) >= 6, 'every draft is logged with why this clip and why this time');
}

async function approveRejectFlow(ctx: Ctx): Promise<void> {
  const drafts = await import('../drafts');
  const { Clip } = await import('../../../models/Clip');
  const { SocialPost } = await import('../../../models/SocialPost');
  const { clipFinished } = await import('../clipEvents');
  const a = await draftsOf(ctx.accA);
  const d85 = a.find((d) => String(d.clipId) === ctx.clips.c85);
  const d70 = a.find((d) => String(d.clipId) === ctx.clips.c70);
  check(await statusOf(() => drafts.approveDraft(ctx.viewer, String(d85?._id), {})) === 403, 'a viewer cannot approve');
  const bad = await statusOf(() => drafts.approveDraft(ctx.owner, String(d85?._id), { fields: { ...d85?.fields, title: 'x'.repeat(101) } }));
  check(bad === 400, 'edited words are checked by the platform (title over 100)', bad);
  const v = await drafts.approveDraft(ctx.owner, String(d85?._id), { fields: { ...d85?.fields, title: 'Edited title' } });
  check(v.status === 'approved' && (await Clip.findById(ctx.clips.c85).lean<{ status: string }>())?.status === 'rendering', 'approving a clip without a file starts its render and waits', v.status);
  await Clip.updateOne({ _id: ctx.clips.c85 }, { $set: { status: 'ready', s3Key: 'clips/check/85.mp4', size: 2_000_000, aspectRatio: '9:16' } });
  await clipFinished(ctx.clips.c85, true);
  const queued = (await draftsOf(ctx.accA)).find((d) => String(d.clipId) === ctx.clips.c85);
  const post = queued?.postId ? await SocialPost.findById(queued.postId).lean<ISocialPost>() : null;
  check(queued?.status === 'queued' && post?.youtube?.title === 'Edited title' && post.publisher?.auto === false && post.status === 'scheduled', 'when the file is made it goes into the queue with the edited words', { s: queued?.status, t: post?.youtube?.title });
  await drafts.rejectDraft(ctx.owner, String(d70?._id));
  check(await statusOf(() => drafts.approveDraft(ctx.owner, String(d70?._id), {})) === 409, 'a rejected draft cannot be approved');
  const { runForRecording } = await import('../run');
  await runForRecording(String(ctx.recId), null);
  check((await draftsOf(ctx.accA)).filter((d) => String(d.clipId) === ctx.clips.c70).length === 1, 'a rejected clip is not drafted again for that account');
}

async function pauseAndResume(ctx: Ctx): Promise<void> {
  const pauseMod = await import('../pause');
  const posts = await import('../../social/posts');
  const { SocialPost } = await import('../../../models/SocialPost');
  const { runForRecording } = await import('../run');
  const { zonedParts } = await import('../../social/zonedTime');
  const autoDraft = (await draftsOf(ctx.accB)).find((d) => d.status === 'queued');
  const postId = String(autoDraft?.postId);
  check(await statusOf(() => pauseMod.setPaused(ctx.viewer, true)) === 403, 'a viewer cannot pause');
  await pauseMod.setPaused(ctx.owner, true);
  await posts.editPost(ctx.owner, postId, { when: 'at', scheduledAt: soon(1200) });
  check(await until(async () => (await SocialPost.findById(postId).lean<ISocialPost>())?.publisher?.held === true), 'Pause all: a due Publisher post is held at send time');
  await pause(600);
  check(!sent.has(postId), 'a held post is not sent');
  const paused = await runForRecording(String(ctx.recId), null);
  check(paused?.drafted === 0 && /Paused/.test(paused.note), 'a run while paused drafts nothing', paused);
  await pauseMod.setPaused(ctx.owner, false);
  const moved = await SocialPost.findById(postId).lean<ISocialPost>();
  const at = moved?.scheduledAt ? zonedParts(moved.scheduledAt.getTime(), TZ) : null;
  check(moved?.status === 'scheduled' && !moved.publisher?.held && Boolean(at) && (at?.hour === 9 || at?.hour === 12), 'Resume gives it a new posting time by the same rules', { status: moved?.status, at });
  await pause(800);
  check(!sent.has(postId), 'resuming does not send held posts at once');
}

async function sendTimeRights(ctx: Ctx): Promise<void> {
  const posts = await import('../../social/posts');
  const settings = await import('../settings');
  const drafts = await import('../drafts');
  const { SocialPost } = await import('../../../models/SocialPost');
  const { Workspace } = await import('../../../models/Workspace');
  const autoPost = String((await draftsOf(ctx.accB)).find((d) => d.auto)?.postId);
  await posts.editPost(ctx.owner, autoPost, { when: 'at', scheduledAt: soon(1200) });
  await settings.saveAccount(ctx.owner, ctx.accB, { mode: 'drafts' });
  check(await until(async () => (await SocialPost.findById(autoPost).lean<ISocialPost>())?.status === 'failed'), 'autopilot turned off before send time: the autopilot post stops');
  check(!sent.has(autoPost) && /Autopilot was turned off/.test((await SocialPost.findById(autoPost).lean<ISocialPost>())?.error ?? ''), 'with the reason, and nothing sent');
  await posts.retryPost(ctx.owner, autoPost);
  check(await until(async () => sent.get(autoPost) === 1), 'Try again sends it as a person\'s decision');
  const pendingB = (await draftsOf(ctx.accB)).find((d) => d.status === 'pending' && String(d.clipId) === ctx.clips.c75);
  await drafts.approveDraft(ctx.editor, String(pendingB?._id), {});
  const edPost = String((await draftsOf(ctx.accB)).find((d) => String(d.clipId) === ctx.clips.c75)?.postId);
  await posts.editPost(ctx.owner, edPost, { when: 'at', scheduledAt: soon(1500) });
  await Workspace.updateOne({ _id: ctx.wsId }, { $pull: { members: { userId: new mongoose.Types.ObjectId(ctx.editor) } } });
  check(await until(async () => (await SocialPost.findById(edPost).lean<ISocialPost>())?.status === 'failed'), 'the approver removed from the workspace: the post stops at send time');
  check(!sent.has(edPost), 'and is not sent');
}

async function restart(ctx: Ctx): Promise<void> {
  const { PublisherDraft } = await import('../../../models/PublisherDraft');
  const { SocialPost } = await import('../../../models/SocialPost');
  const { recoverPublisherDrafts } = await import('../drafts');
  const d = (await draftsOf(ctx.accB)).find((x) => x.status === 'pending');
  await Clip().updateOne({ _id: d?.clipId }, { $set: { status: 'ready', s3Key: 'clips/check/r.mp4', size: 1_000_000, aspectRatio: '9:16' } });
  // As if the server stopped right after the approval was saved.
  await PublisherDraft.updateOne({ _id: d?._id }, { $set: { status: 'approved', decidedBy: new mongoose.Types.ObjectId(ctx.owner), decidedAt: new Date() } });
  await recoverPublisherDrafts();
  await recoverPublisherDrafts();
  const n = await SocialPost.countDocuments({ requestKey: `pub-${String(d?._id)}` });
  check(n === 1, 'after a restart an approved draft is posted exactly once', n);
}

function Clip() { return mongoose.model('Clip'); }

async function privacy(ctx: Ctx): Promise<void> {
  const p = await import('../privacy');
  const { PublisherDraft } = await import('../../../models/PublisherDraft');
  const { PublisherLog } = await import('../../../models/PublisherLog');
  const { PublisherSettings } = await import('../../../models/PublisherSettings');
  const { SECTIONS } = await import('../../accountExportSections');
  const names = SECTIONS.map((s) => s.name);
  check(['publisherDrafts', 'publisherLog', 'publisherSettings'].every((n) => names.includes(n)), 'drafts, log and settings are in the data export');
  await PublisherSettings.updateOne({ workspaceId: ctx.wsId, 'accounts.accountId': new mongoose.Types.ObjectId(ctx.accA) }, { $set: { 'accounts.$.mode': 'auto', 'accounts.$.setBy': new mongoose.Types.ObjectId(ctx.owner) } });
  await p.forgetPublisherOf(new mongoose.Types.ObjectId(ctx.owner));
  const s = await PublisherSettings.findOne({ workspaceId: ctx.wsId }).lean<{ accounts: Array<{ mode: string; setBy?: unknown }> }>();
  check(Boolean(s?.accounts.every((a) => a.mode !== 'auto' && !a.setBy)), 'deleting the person who turned on autopilot turns it back to drafts', s?.accounts);
  check((await PublisherDraft.countDocuments({ workspaceId: ctx.wsId })) === 0, 'and their drafts go');
  await p.deletePublisherOfAccount(new mongoose.Types.ObjectId(ctx.accA));
  check((await PublisherLog.countDocuments({ accountId: ctx.accA })) === 0, 'disconnecting an account removes its log lines');
  await p.deletePublisherOfRecording(ctx.recId);
  check((await PublisherLog.countDocuments({ recordingId: ctx.recId })) === 0, 'deleting the recording removes its log lines');
  await p.deletePublisherOfWorkspaces([ctx.wsId]);
  check((await PublisherLog.countDocuments({ workspaceId: ctx.wsId })) + (await PublisherSettings.countDocuments({ workspaceId: ctx.wsId })) === 0, 'removing the workspace removes the rest');
}

const signals = { paceRatio: 1.2, hookCount: 1, questionCount: 1, meanConfidence: 0.9, durationSec: 40 };

async function fixtures(): Promise<Ctx> {
  const User = (await import('../../../models/User')).default;
  const { Workspace } = await import('../../../models/Workspace');
  const { Project, Recording } = await import('../../../models/Project');
  const { Clip: ClipModel } = await import('../../../models/Clip');
  const { SocialAccount } = await import('../../../models/SocialAccount');
  const { SocialPost } = await import('../../../models/SocialPost');
  const { PublisherDraft } = await import('../../../models/PublisherDraft');
  const { seal } = await import('../../../utils/secretBox');
  const posts = await import('../../social/posts');
  await Promise.all([SocialPost.init(), PublisherDraft.init()]);
  const mk = (name: string, tag: string) => User.create({ name, email: `${tag}.pub.${process.pid}@example.test`, provider: 'local', emailVerified: true });
  const [o, v, e] = await Promise.all([mk('Pat Pub', 'owner'), mk('Vic Pub', 'viewer'), mk('Eve Pub', 'editor')]);
  const ids = [o._id, v._id, e._id] as Id[];
  const ws = await Workspace.create({ name: 'Publisher team', ownerId: ids[0], members: [{ userId: ids[0], role: 'owner', joinedAt: new Date() }, { userId: ids[1], role: 'viewer', joinedAt: new Date() }, { userId: ids[2], role: 'editor', joinedAt: new Date() }] });
  await User.updateMany({ _id: { $in: ids } }, { $set: { currentWorkspaceId: ws._id } });
  const show = await Project.create({ userId: ids[0], workspaceId: ws._id, name: 'Publisher show' });
  const take = await Recording.create({ projectId: show._id, name: 'Episode 1', duration: 600, status: 'ready' });
  const clip = async (score: number, ready: boolean) => String((await ClipModel.create({
    recordingId: take._id, projectId: show._id, userId: ids[0], startSec: score, endSec: score + 40, transcript: `Clip at ${score}. Podcasts grow with consistency and editing.`,
    title: `Moment ${score}`, score, signals, reasons: ['a strong hook'], detectorVersion: 'pub-check', status: ready ? 'ready' : 'suggested',
    ...(ready ? { s3Key: `clips/check/${score}.mp4`, size: 2_000_000, aspectRatio: '9:16' } : {}),
  }))._id);
  const clips = { c95: await clip(95, true), c85: await clip(85, false), c75: await clip(75, true), c70: await clip(70, true), c40: await clip(40, true) };
  const acc = (n: string) => SocialAccount.create({
    workspaceId: ws._id, userId: ids[0], platform: 'youtube', externalId: `UC-pub-${n}-${process.pid}`, name: `Channel ${n}`,
    accessSealed: seal('fake-access', 'platform-tokens'), refreshSealed: seal('fake-refresh', 'platform-tokens'), expiresAt: new Date(Date.now() + 3600_000),
    scopes: ['https://www.googleapis.com/auth/youtube.upload', 'https://www.googleapis.com/auth/youtube.readonly'],
  });
  const [a, b] = [await acc('A'), await acc('B')];
  // Posted by hand to A a week ahead: the Publisher must never draft it for A.
  await posts.createPosts(String(ids[0]), { source: { kind: 'clip', id: clips.c75 }, when: 'at', scheduledAt: soon(7 * 86_400_000), targets: [{ accountId: String(a._id), youtube: { title: 'By hand', description: '', madeForKids: false, privacy: 'private' } }] });
  return { owner: String(ids[0]), viewer: String(ids[1]), editor: String(ids[2]), wsId: ws._id as Id, recId: take._id as Id, showId: show._id as Id, accA: String(a._id), accB: String(b._id), clips };
}

async function cleanup(ctx: Ctx | null): Promise<void> {
  const User = (await import('../../../models/User')).default;
  const { Workspace } = await import('../../../models/Workspace');
  const { Project, Recording } = await import('../../../models/Project');
  const { SocialAccount } = await import('../../../models/SocialAccount');
  const { SocialPost } = await import('../../../models/SocialPost');
  const { PostingSchedule } = await import('../../../models/PostingSchedule');
  const users = await User.find({ email: new RegExp(`\\.pub\\.${process.pid}@example\\.test$`) }).distinct('_id');
  if (ctx) {
    const p = await import('../privacy');
    await p.deletePublisherOfWorkspaces([ctx.wsId]);
    await Promise.all([
      SocialPost.deleteMany({ workspaceId: ctx.wsId }), PostingSchedule.deleteMany({ workspaceId: ctx.wsId }), SocialAccount.deleteMany({ workspaceId: ctx.wsId }),
      Clip().deleteMany({ projectId: ctx.showId }), Recording.deleteMany({ projectId: ctx.showId }), Project.deleteMany({ _id: ctx.showId }),
    ]);
  }
  await Workspace.deleteMany({ $or: [{ ownerId: { $in: users } }, { personalOf: { $in: users } }] });
  await User.deleteMany({ _id: { $in: users } });
}

/** The Publisher ranks by the AI moment score when it still matches the clip (viral-llm-scoring), else by Clip.score; same 0-100 scale. */
async function momentScores(ctx: Ctx): Promise<void> {
  const { Clip } = await import('../../../models/Clip');
  const { momentKey } = await import('../../momentScore/momentView');
  const { withMomentScores } = await import('../run');
  const at = new Date();
  const fresh = await Clip.findById(ctx.clips.c40).lean<{ startSec: number; endSec: number; transcript: string }>();
  if (!fresh) { check(false, 'moment scores: fixture clip'); return; }
  const key = momentKey(fresh.startSec, fresh.endSec, [], fresh.transcript);
  await Clip.updateOne({ _id: ctx.clips.c40 }, { $set: { moment: { label: 'hook', score: 88, reason: 'r', hook: '', key, model: 'check', scoredAt: at } } });
  await Clip.updateOne({ _id: ctx.clips.c70 }, { $set: { moment: { label: 'hook', score: 10, reason: 'r', hook: '', key: 'stale-key', model: 'check', scoredAt: at } } });
  const rows = await Clip.find({ recordingId: ctx.recId }).select('userId projectId recordingId title transcript score status kind reasons hostMarked startSec endSec').lean();
  const scored = await withMomentScores(rows as never, ctx.recId);
  const of = (id: string) => scored.find((c) => String(c._id) === id);
  check(of(ctx.clips.c40)?.score === 88 && of(ctx.clips.c40)?.scoreBy === 'ai', 'moment scores: a current AI read replaces the detector score', of(ctx.clips.c40));
  check(of(ctx.clips.c70)?.score === 70 && of(ctx.clips.c70)?.scoreBy === 'detector', 'moment scores: a stale AI read (words or cut changed) falls back to Clip.score', of(ctx.clips.c70));
}

async function main(): Promise<void> {
  const redis = await throwawayRedis();
  await openCheckDb('publisher');
  await installFakeYoutube();
  const social = await import('../../../queues/socialPublishQueue');
  const pubQ = await import('../../../queues/publisherQueue');
  const render = await import('../../../queues/clipRenderQueue');
  // Renders are simulated here: this process must not pick up the render jobs the Publisher queues.
  await render.clipRenderQueue.pause(true);
  let ctx: Ctx | null = null;
  try {
    ctx = await fixtures();
    await offAndRoles(ctx);
    await setUp(ctx);
    await firstRun(ctx);
    await noRepost(ctx);
    await approveRejectFlow(ctx);
    await pauseAndResume(ctx);
    await sendTimeRights(ctx);
    await restart(ctx);
    await momentScores(ctx);
    await privacy(ctx);
  } finally {
    await cleanup(ctx);
    for (const q of [social.socialPublishQueue, pubQ.publisherQueue, render.clipRenderQueue]) {
      await q.obliterate({ force: true }).catch(() => undefined);
      await q.close().catch(() => undefined);
    }
    await closeCheckDb();
    redis?.kill();
  }
  process.stdout.write(`${passed} passed, ${failed} failed\n`);
  process.exit(failed ? 1 : 0);
}

main().catch((error: unknown) => { process.stderr.write(`${(error as Error).stack ?? String(error)}\n`); process.exit(1); });
