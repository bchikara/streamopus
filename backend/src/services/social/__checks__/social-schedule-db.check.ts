/**
 * The scheduler against a real local Mongo and a real Bull queue, with a fake
 * YouTube adapter (no network): a post waits for its time and is sent once;
 * a resent Publish (same request key) makes no second post; after a
 * "restart" (the queued job lost) recovery queues it again exactly once;
 * an edit moves the time and changes the words, and the job left behind
 * does nothing; cancel stops it; a failed post goes out on Try again;
 * "Add to queue" takes the next free posting time in the workspace's zone;
 * viewers cannot change posts; account deletion removes posts and times.
 *
 * No wall-clock budgets: every wait follows the post's own queue turns (a
 * job of the real queue settling), so a loaded machine only makes it
 * slower, never wrong. "Before its time" is checked on the time the fake
 * platform was called, and a time that has to pass is moved into the past
 * on the row (the scheduler reads it from there) instead of slept through.
 *
 *   run:   npx tsx src/services/social/__checks__/social-schedule-db.check.ts
 *   needs: a local mongod on :27017 (MONGODB_URI's server, default
 *          localhost). Uses a database of its own, dropped at the end, and
 *          starts its own throwaway redis-server on a free port, so no other
 *          backend's or run's posts and jobs are touched (falls back to
 *          REDIS_HOST/PORT with a throwaway queue prefix when redis-server is
 *          not installed). Uses throwaway users on example.test.
 */
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import net from 'node:net';

let failed = 0;
let passed = 0;
function check(ok: boolean, name: string, detail?: unknown): void {
  if (ok) { passed++; return; }
  failed++;
  process.stdout.write(`FAIL ${name}${detail === undefined ? '' : ` ${JSON.stringify(detail)}`}\n`);
}

const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function until(fn: () => Promise<boolean>, ms: number): Promise<boolean> {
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

/** A throwaway Redis, or null to use the configured one. */
async function throwawayRedis(): Promise<ChildProcess | null> {
  if (spawnSync('redis-server', ['--version']).status !== 0) {
    process.stdout.write('note: redis-server not installed; using the configured Redis with a throwaway queue prefix\n');
    return null;
  }
  const port = await freePort();
  const child = spawn('redis-server', ['--port', String(port), '--save', '', '--appendonly', 'no'], { stdio: 'ignore' });
  process.env.REDIS_HOST = '127.0.0.1';
  process.env.REDIS_PORT = String(port);
  await until(async () => new Promise<boolean>((r) => { const s = net.connect(port, '127.0.0.1', () => { s.end(); r(true); }); s.on('error', () => r(false)); }), 60_000);
  return child;
}

/**
 * The same server, a database of this run's own. Recovery after a "restart"
 * re-queues every unfinished post in the database, as the server does at
 * boot. Two runs sharing a database (another worktree, a parallel
 * run-checks) each have their own Redis, so one run's recovery took the
 * other's scheduled posts into its own queue and its fake platform sent
 * them: the owning run never saw "sent at its time".
 */
function ownDatabase(base: string): string {
  const url = new URL(base);
  url.pathname = `/opus-check-schedule-${process.pid}`;
  return url.toString();
}
process.env.MONGODB_URI = ownDatabase(process.env.MONGODB_URI ?? 'mongodb://localhost:27017/opus-e2e');
process.env.JWT_SECRET ??= 'check-only-secret';
process.env.JWT_REFRESH_SECRET ??= 'check-only-refresh-secret';
process.env.SOCIAL_TOKEN_SECRET = 'check-only-social-token-secret-0123456789';
process.env.YOUTUBE_CLIENT_ID = 'check-client';
process.env.YOUTUBE_CLIENT_SECRET = 'check-secret';
process.env.SOCIAL_QUEUE_PREFIX = `cue-check-${process.pid}`;
process.env.EMAIL_MODE = 'outbox';

import mongoose from 'mongoose';
import type { ISocialPost } from '../../../models/SocialPost';

type Id = mongoose.Types.ObjectId;
interface Ctx { owner: string; viewer: string; accountId: string; exportId: string; wsId: Id }

const sent = new Map<string, { count: number; title: string; at: number }>();
let failNext = false;

async function installFakeYoutube(): Promise<void> {
  const { platforms } = await import('../platformRegistry');
  const { SocialPost } = await import('../../../models/SocialPost');
  const { SocialError } = await import('../types');
  const real = platforms.require('youtube');
  platforms.register({
    ...real,
    upload: async (post: ISocialPost) => {
      if (failNext) { failNext = false; throw new SocialError('fatal', 'The fake platform said no.'); }
      const id = String(post._id);
      const prev = sent.get(id);
      sent.set(id, { count: (prev?.count ?? 0) + 1, title: post.youtube?.title ?? '', at: prev?.at ?? Date.now() });
      await SocialPost.updateOne({ _id: post._id }, { $set: { status: 'published', url: `https://fake.test/${id}`, publishedAt: new Date() } });
    },
    poll: async () => ({ state: 'published' }),
  });
}

/** The server's registry: the six publish platforms are real adapters, Twitch is not one, nothing is "not available". */
async function registryCovers(): Promise<void> {
  const { platforms } = await import('../platformRegistry');
  const { socialConfig } = await import('../config');
  const cfg = socialConfig();
  check(platforms.all().map((a) => a.id).join() === 'youtube,tiktok,instagram,facebook,linkedin,x', 'registry: six publish adapters', platforms.all().map((a) => a.id));
  check(platforms.get('twitch') === undefined, 'registry: Twitch is live only');
  check(platforms.info(cfg).every((p) => p.state !== 'not-available'), 'registry: nothing left not available');
  check(platforms.require('instagram').pollForMs === 23 * 3600_000, 'registry: Instagram keeps checking for 23 hours');
  const src = { kind: 'export', name: 'Show', aspect: '16:9', size: 10 * 1024 ** 2, durationSec: 60, contentType: 'video/mp4' } as never;
  const ig = platforms.require('instagram').build({ caption: 'Hello #a' }, { src, at: null, cfg });
  check(ig.ok && 'instagram' in ig.value.doc, 'registry: Instagram builds its fields', ig);
  const reel = platforms.require('facebook').build({ format: 'reel' }, { src, at: null, cfg });
  check(!reel.ok && /vertical/.test(reel.errors.join(' ')), 'registry: a 16:9 Facebook Reel is refused', reel);
  const x = platforms.require('x').build({ text: 'a'.repeat(300) }, { src, at: null, cfg, account: { platform: 'x', organizations: [], textLimit: 280 } });
  check(!x.ok, 'registry: X holds the account post length', x);
  const li = platforms.require('linkedin').build({ commentary: 'Post', author: 'member' }, { src, at: null, cfg, account: { platform: 'linkedin', organizations: [] } });
  check(li.ok && 'linkedin' in li.value.doc, 'registry: LinkedIn builds its fields', li);
}

/** Ids of publish jobs that have run (completed or failed), and who waits for one. */
const settled = new Set<string>();
const waiters = new Map<string, () => void>();
/** Only a guard against a hang: no step is expected to take anywhere near this. */
const HANG_MS = 180_000;

async function watchTurns(): Promise<void> {
  const q = await import('../../../queues/socialPublishQueue');
  const done = (job: { id: unknown }) => { const id = String(job.id); settled.add(id); waiters.get(id)?.(); waiters.delete(id); };
  q.socialPublishQueue.on('completed', done);
  q.socialPublishQueue.on('failed', done);
}

/** Resolves true once the job has run; false only on a hang. */
function turnSettled(jobId: string): Promise<boolean> {
  if (settled.has(jobId)) return Promise.resolve(true);
  return new Promise((resolve) => {
    const t = setTimeout(() => { waiters.delete(jobId); resolve(false); }, HANG_MS);
    waiters.set(jobId, () => { clearTimeout(t); resolve(true); });
  });
}

async function currentTurn(postId: string): Promise<string> {
  const { SocialPost } = await import('../../../models/SocialPost');
  const row = await SocialPost.findById(postId).lean<{ jobSeq: number }>();
  return `social-${postId}-${row?.jobSeq}`;
}

/** Follows the post's turns, one settled job at a time, until `done` holds. */
async function afterTurns(postId: string, done: () => boolean | Promise<boolean>, turns = 6): Promise<boolean> {
  for (let i = 0; i < turns; i++) {
    if (!(await turnSettled(await currentTurn(postId)))) return false;
    if (await done()) return true;
  }
  return false;
}

/** Runs the post's waiting turn now instead of at its delay, and waits for it. */
async function runTurnNow(postId: string): Promise<boolean> {
  const q = await import('../../../queues/socialPublishQueue');
  const id = await currentTurn(postId);
  const job = await q.socialPublishQueue.getJob(id);
  if (job && (await job.isDelayed())) await job.promote();
  return turnSettled(id);
}

/** The time a scheduled post waits for has come: its time is moved into the past (the scheduler reads it from the row). */
async function timeComes(postId: string): Promise<void> {
  const { SocialPost } = await import('../../../models/SocialPost');
  await SocialPost.updateOne({ _id: postId }, { $set: { scheduledAt: new Date(Date.now() - 1000) } });
}

async function queuedTurns(postId: string): Promise<number> {
  const q = await import('../../../queues/socialPublishQueue');
  return (await q.socialPublishQueue.getJobs(['delayed', 'waiting', 'active'])).filter((j) => j?.data.postId === postId).length;
}

const target = (ctx: Ctx, title: string) => ({ accountId: ctx.accountId, youtube: { title, description: '', madeForKids: false, privacy: 'private' } });
const soon = (ms: number) => new Date(Date.now() + ms).toISOString();

/** A real delayed job: the post waits for its time on the queue's own timer and is sent once. */
async function sendOnceAndIdempotent(ctx: Ctx): Promise<void> {
  const posts = await import('../posts');
  const { SocialPost } = await import('../../../models/SocialPost');
  const at = Date.now() + 2500;
  const body = { source: { kind: 'export', id: ctx.exportId }, when: 'at', scheduledAt: new Date(at).toISOString(), requestKey: `key-${process.pid}-a`, targets: [target(ctx, 'First')] };
  const [a] = await posts.createPosts(ctx.owner, body);
  const [again] = await posts.createPosts(ctx.owner, body);
  check(a.id === again.id, 'a resent Publish returns the same post');
  check((await SocialPost.countDocuments({ requestKey: body.requestKey })) === 1, 'only one post row for one press of Publish');
  check((await queuedTurns(a.id)) <= 1, 'a resent Publish queues no second turn');
  check(await afterTurns(a.id, () => sent.has(a.id)), 'sent at its time', sent.get(a.id));
  check((sent.get(a.id)?.at ?? 0) >= at, 'nothing is sent before its time', { at, sent: sent.get(a.id) });
  // The turn after the upload (its status check, queued for later) runs now: it must not upload again.
  check(await runTurnNow(a.id), 'the turn after the upload runs');
  check(sent.get(a.id)?.count === 1, 'sent exactly once', sent.get(a.id));
}

async function restartRecovery(ctx: Ctx): Promise<void> {
  const posts = await import('../posts');
  const q = await import('../../../queues/socialPublishQueue');
  const [p] = await posts.createPosts(ctx.owner, { source: { kind: 'export', id: ctx.exportId }, when: 'at', scheduledAt: soon(3600_000), targets: [target(ctx, 'Survives restart')] });
  const at = new Date(p.scheduledAt ?? 0).getTime();
  const { SocialPost } = await import('../../../models/SocialPost');
  const row = await SocialPost.findById(p.id).lean<{ jobSeq: number }>();
  const job = await q.socialPublishQueue.getJob(`social-${p.id}-${row?.jobSeq}`);
  check(Boolean(job), 'a scheduled post has a delayed job');
  await job?.remove();
  await q.recoverSocialPosts();
  await q.recoverSocialPosts();
  const jobs = (await q.socialPublishQueue.getJobs(['delayed', 'waiting', 'active'])).filter((j) => j?.data.postId === p.id);
  const current: typeof jobs = [];
  for (const j of jobs) if (await q.isCurrentTurn(j.data)) current.push(j);
  check(current.length === 1, 'recovery after a restart queues one current turn, not two', { jobs: jobs.length, current: current.length });
  check(jobs.every((j) => j.timestamp + (j.opts.delay ?? 0) >= at - 5), 'recovered for its own time, not at once', jobs.map((j) => ({ due: j.timestamp + (j.opts.delay ?? 0), at })));
  check(await runTurnNow(p.id) && !sent.has(p.id), 'a recovered turn run before its time sends nothing');
  await timeComes(p.id);
  check(await runTurnNow(p.id) && sent.get(p.id)?.count === 1, 'the recovered post is sent once its time comes', sent.get(p.id));
}

async function editMovesAndStaleJobIdles(ctx: Ctx): Promise<void> {
  const posts = await import('../posts');
  const q = await import('../../../queues/socialPublishQueue');
  const { SocialPost } = await import('../../../models/SocialPost');
  const [p] = await posts.createPosts(ctx.owner, { source: { kind: 'export', id: ctx.exportId }, scheduledAt: soon(3600_000), targets: [target(ctx, 'Old words')] });
  const before = await SocialPost.findById(p.id).lean<{ jobSeq: number }>();
  const at = Date.now() + 2000;
  const edited = await posts.editPost(ctx.owner, p.id, { when: 'at', scheduledAt: new Date(at).toISOString(), fields: { title: 'New words', description: '', madeForKids: false, privacy: 'private' } });
  check(edited.title === 'New words' && edited.status === 'scheduled', 'an edit changes the words and keeps it scheduled', edited);
  const stale = await q.socialPublishQueue.getJob(`social-${p.id}-${before?.jobSeq}`);
  check(!stale, 'the old job is removed');
  check(!(await q.isCurrentTurn({ postId: p.id, seq: before?.jobSeq ?? 0 })), 'a job left behind by an edit is not the current turn');
  check(await afterTurns(p.id, () => sent.has(p.id)) && (sent.get(p.id)?.at ?? 0) >= at, 'the edited post goes at its new time', { at, sent: sent.get(p.id) });
  check(sent.get(p.id)?.title === 'New words', 'with the new words', sent.get(p.id));
  const bad = await posts.editPost(ctx.owner, p.id, { scheduledAt: soon(60_000) }).then(() => 0, (e: { status?: number }) => e.status ?? 500);
  check(bad === 409, 'a published post cannot be edited', bad);
}

async function cancelAndRetry(ctx: Ctx): Promise<void> {
  const posts = await import('../posts');
  const { SocialPost } = await import('../../../models/SocialPost');
  const { runPost } = await import('../runPost');
  const [c] = await posts.createPosts(ctx.owner, { source: { kind: 'export', id: ctx.exportId }, scheduledAt: soon(3600_000), targets: [target(ctx, 'Cancelled')] });
  check((await posts.removePost(ctx.owner, c.id)) === 'cancelled', 'a waiting post is cancelled');
  check((await queuedTurns(c.id)) === 0, 'a cancelled post has no turn left');
  await timeComes(c.id);
  check((await runPost(c.id)) === null && !sent.has(c.id), 'a cancelled post is never sent, even by a turn left behind once its time comes');
  failNext = true;
  const [f] = await posts.createPosts(ctx.owner, { source: { kind: 'export', id: ctx.exportId }, when: 'now', targets: [target(ctx, 'Fails first')] });
  check(await afterTurns(f.id, async () => (await SocialPost.findById(f.id).lean<{ status: string }>())?.status === 'failed'), 'a refused post is failed with the reason');
  const fixed = await posts.editPost(ctx.owner, f.id, { fields: { title: 'Fixed words', description: '', madeForKids: false, privacy: 'private' } });
  check(fixed.status === 'failed' && fixed.title === 'Fixed words', 'a failed post can have its words fixed before Try again', fixed);
  await posts.retryPost(ctx.owner, f.id);
  check(await afterTurns(f.id, () => sent.has(f.id)) && sent.get(f.id)?.count === 1, 'Try again sends it');
  check(sent.get(f.id)?.title === 'Fixed words', 'with the fixed words');
}

async function queueSlots(ctx: Ctx): Promise<void> {
  const posts = await import('../posts');
  const sched = await import('../postingSchedule');
  const { zonedParts } = await import('../zonedTime');
  const none = await posts.createPosts(ctx.owner, { source: { kind: 'export', id: ctx.exportId }, when: 'queue', targets: [target(ctx, 'Q0')] }).then(() => 0, (e: { status?: number }) => e.status ?? 500);
  check(none === 409, 'Add to queue with no posting times says so', none);
  const tz = 'Asia/Tokyo';
  const slots = [{ day: 2, minute: 540 }, { day: 4, minute: 540 }];
  const view = await sched.saveSchedule(ctx.owner, { timeZone: tz, slots });
  check(view.timeZone === tz && view.slots.length === 2 && Boolean(view.next), 'posting times saved with the next free time', view);
  const refused = await sched.saveSchedule(ctx.viewer, { timeZone: tz, slots }).then(() => 0, (e: { status?: number }) => e.status ?? 500);
  check(refused === 403, 'a viewer cannot change posting times', refused);
  const [q1] = await posts.createPosts(ctx.owner, { source: { kind: 'export', id: ctx.exportId }, when: 'queue', targets: [target(ctx, 'Q1')] });
  const [q2] = await posts.createPosts(ctx.owner, { source: { kind: 'export', id: ctx.exportId }, when: 'queue', targets: [target(ctx, 'Q2')] });
  const at = [q1, q2].map((p) => new Date(p.scheduledAt ?? 0).getTime());
  const local = at.map((ms) => zonedParts(ms, tz));
  check(q1.queued && q2.queued && at[1] > at[0], 'two queue adds take two different times, in order', at);
  check(local.every((l) => (l.weekday === 2 || l.weekday === 4) && l.hour === 9 && l.minute === 0), 'each at Tue/Thu 9:00 Tokyo time', local);
  const deniedEdit = await posts.editPost(ctx.viewer, q1.id, { scheduledAt: soon(60_000) }).then(() => 0, (e: { status?: number }) => e.status ?? 500);
  check(deniedEdit === 403, 'a viewer cannot move a post', deniedEdit);
  await posts.removePost(ctx.owner, q1.id);
  await posts.removePost(ctx.owner, q2.id);
}

async function deletion(ctx: Ctx): Promise<void> {
  const { SocialPost } = await import('../../../models/SocialPost');
  const { PostingSchedule } = await import('../../../models/PostingSchedule');
  const { deletePostsOf } = await import('../posts');
  const { deleteSchedulesOf } = await import('../postingSchedule');
  const uid = new mongoose.Types.ObjectId(ctx.owner);
  await Promise.all([deletePostsOf(uid), deleteSchedulesOf(uid)]);
  check((await SocialPost.countDocuments({ userId: uid })) === 0, 'account deletion removes their posts');
  check((await PostingSchedule.countDocuments({ userId: uid })) === 0, 'and the posting times they set');
}

async function fixtures(): Promise<{ ctx: Ctx; ids: Id[]; wsId: Id }> {
  const User = (await import('../../../models/User')).default;
  const { Workspace } = await import('../../../models/Workspace');
  const { Project, Recording, Export } = await import('../../../models/Project');
  const { SocialAccount } = await import('../../../models/SocialAccount');
  const { SocialPost } = await import('../../../models/SocialPost');
  const { seal } = await import('../../../utils/secretBox');
  await SocialPost.init();
  const mk = (name: string, email: string) => User.create({ name, email, provider: 'local', emailVerified: true });
  const users = await Promise.all([mk('Sam Sched', `sam.sched.${process.pid}@example.test`), mk('Val Sched', `val.sched.${process.pid}@example.test`)]);
  const ids = users.map((u) => u._id as Id);
  const ws = await Workspace.create({ name: 'Schedule team', ownerId: ids[0], members: [{ userId: ids[0], role: 'owner', joinedAt: new Date() }, { userId: ids[1], role: 'viewer', joinedAt: new Date() }] });
  await User.updateMany({ _id: { $in: ids } }, { $set: { currentWorkspaceId: ws._id } });
  const show = await Project.create({ userId: ids[0], workspaceId: ws._id, name: 'Schedule show' });
  const take = await Recording.create({ projectId: show._id, name: 'Take 1', duration: 10, status: 'ready' });
  const exp = await Export.create({
    projectId: show._id, recordingId: take._id, editId: new mongoose.Types.ObjectId(), userId: ids[0], name: 'Episode cut', format: 'mp4', kind: 'video',
    status: 'ready', resolution: '1920x1080', durationSec: 60, files: [{ name: 'cut.mp4', key: 'exports/check/cut.mp4', sizeBytes: 1_000_000, contentType: 'video/mp4' }],
  });
  const acc = await SocialAccount.create({
    workspaceId: ws._id, userId: ids[0], platform: 'youtube', externalId: `UC-check-${process.pid}`, name: 'Check channel',
    accessSealed: seal('fake-access', 'platform-tokens'), refreshSealed: seal('fake-refresh', 'platform-tokens'), expiresAt: new Date(Date.now() + 3600_000), scopes: ['https://www.googleapis.com/auth/youtube.upload', 'https://www.googleapis.com/auth/youtube.readonly'],
  });
  return { ctx: { owner: String(ids[0]), viewer: String(ids[1]), accountId: String(acc._id), exportId: String(exp._id), wsId: ws._id as Id }, ids, wsId: ws._id as Id };
}

async function cleanup(ids: Id[], wsId: Id): Promise<void> {
  const User = (await import('../../../models/User')).default;
  const { Workspace } = await import('../../../models/Workspace');
  const { Project, Recording, Export } = await import('../../../models/Project');
  const { SocialAccount } = await import('../../../models/SocialAccount');
  const { SocialPost } = await import('../../../models/SocialPost');
  const { PostingSchedule } = await import('../../../models/PostingSchedule');
  const shows = await Project.find({ userId: { $in: ids } }).distinct('_id');
  await Promise.all([
    SocialPost.deleteMany({ workspaceId: wsId }), PostingSchedule.deleteMany({ workspaceId: wsId }), SocialAccount.deleteMany({ workspaceId: wsId }),
    Export.deleteMany({ projectId: { $in: shows } }), Recording.deleteMany({ projectId: { $in: shows } }), Project.deleteMany({ _id: { $in: shows } }),
    Workspace.deleteMany({ $or: [{ _id: wsId }, { personalOf: { $in: ids } }] }), User.deleteMany({ _id: { $in: ids } }),
  ]);
}

async function main(): Promise<void> {
  const redis = await throwawayRedis();
  await mongoose.connect(process.env.MONGODB_URI ?? '');
  await registryCovers();
  await installFakeYoutube();
  const q = await import('../../../queues/socialPublishQueue');
  await watchTurns();
  const { ctx, ids, wsId } = await fixtures();
  try {
    await sendOnceAndIdempotent(ctx);
    await restartRecovery(ctx);
    await editMovesAndStaleJobIdles(ctx);
    await cancelAndRetry(ctx);
    await queueSlots(ctx);
    await deletion(ctx);
  } finally {
    await cleanup(ids, wsId);
    await q.socialPublishQueue.obliterate({ force: true }).catch(() => undefined);
    await q.socialPublishQueue.close().catch(() => undefined);
    await mongoose.connection.dropDatabase().catch(() => undefined);
    await mongoose.disconnect();
    redis?.kill();
  }
  process.stdout.write(`${passed} passed, ${failed} failed\n`);
  process.exit(failed ? 1 : 0);
}

main().catch((error: unknown) => { process.stderr.write(`${(error as Error).stack ?? String(error)}\n`); process.exit(1); });
