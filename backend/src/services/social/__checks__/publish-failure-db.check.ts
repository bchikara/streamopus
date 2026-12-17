/**
 * Posts never fail silently, end to end against a real local Mongo and the
 * in-process fake of the platforms (SOCIAL_STUB, services/social/stub/): the
 * real YouTube upload, token refresh and error mapping run; only the file's
 * bytes are made up.
 * - a passing outage: the post stays on its way with a retry time, then goes out;
 * - an expired sign-in: the refresh is refused, the post is HELD (not failed),
 *   the account goes to reconnect, its people get one inbox line and one email,
 *   and another post on the account is held without calling the platform;
 * - one-click reconnect (the fake's sign-in page, the real callback) keeps the
 *   same account row; the held posts are released and go out;
 * - a policy refusal fails the post with the reason in plain words and
 *   emails its author, once per failure; with that email turned off in their
 *   settings only the inbox line is written;
 * - a connection ending within the warning window warns once; one that has
 *   ended holds posts like an expired one; the Publish health view says so.
 *
 *   run:   npx tsx src/services/social/__checks__/publish-failure-db.check.ts
 *   needs: a mongod (CHECK_MONGO_URI's server). Its own database (dropped at
 *          the end), its own throwaway redis-server, its own outbox folder.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { checkDbUri, closeCheckDb, openCheckDb } from '../../../utils/__checks__/checkDb';

let failed = 0;
let passed = 0;
function check(ok: boolean, name: string, detail?: unknown): void {
  if (ok) { passed++; return; }
  failed++;
  process.stdout.write(`FAIL ${name}${detail === undefined ? '' : ` ${JSON.stringify(detail)}`}\n`);
}
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function freePort(): Promise<number> {
  return new Promise((resolve) => {
    const srv = net.createServer();
    srv.listen(0, '127.0.0.1', () => { const port = (srv.address() as net.AddressInfo).port; srv.close(() => resolve(port)); });
  });
}

async function throwawayRedis(): Promise<ChildProcess> {
  if (spawnSync('redis-server', ['--version']).status !== 0) throw new Error('redis-server is not installed; this check never uses a shared Redis.');
  const port = await freePort();
  const child = spawn('redis-server', ['--port', String(port), '--save', '', '--appendonly', 'no'], { stdio: 'ignore' });
  process.env.REDIS_HOST = '127.0.0.1';
  process.env.REDIS_PORT = String(port);
  for (let i = 0; i < 50; i++) {
    const up = await new Promise<boolean>((r) => { const s = net.connect(port, '127.0.0.1', () => { s.end(); r(true); }); s.on('error', () => r(false)); });
    if (up) break;
    await pause(100);
  }
  return child;
}

const outbox = fs.mkdtempSync(path.join(os.tmpdir(), 'cue-pubfail-'));
process.env.MONGODB_URI = checkDbUri('publish-failure');
process.env.JWT_SECRET ??= 'check-only-secret';
process.env.JWT_REFRESH_SECRET ??= 'check-only-refresh-secret';
process.env.SOCIAL_TOKEN_SECRET = 'check-only-social-token-secret-0123456789';
process.env.SOCIAL_STUB = 'true';
process.env.SOCIAL_RETRY_SCALE = '0.001';
process.env.SOCIAL_QUEUE_PREFIX = `cue-pubfail-${process.pid}`;
// The check runs each turn itself; the queue only has to accept jobs.
process.env.PROCESS_ROLE = 'api';
process.env.EMAIL_MODE = 'outbox';
process.env.EMAIL_OUTBOX_DIR = outbox;
process.env.PUBLIC_API_URL = 'https://api.cue.test';

import mongoose from 'mongoose';
import type { ISocialPost } from '../../../models/SocialPost';

type Id = mongoose.Types.ObjectId;
interface Ctx { owner: string; ownerMail: string; wsId: Id; exportId: string; accountId: string }

async function fixtures(): Promise<Ctx> {
  const User = (await import('../../../models/User')).default;
  const { Workspace } = await import('../../../models/Workspace');
  const { Project, Recording, Export } = await import('../../../models/Project');
  const { SocialAccount } = await import('../../../models/SocialAccount');
  const { SocialPost } = await import('../../../models/SocialPost');
  const { Notification } = await import('../../../models/Notification');
  const { PURPOSE_SCOPES } = await import('../oauth');
  const { seal } = await import('../../../utils/secretBox');
  const { STUB_YOUTUBE } = await import('../stub/fakeYoutubeTiktok');
  await Promise.all([SocialPost.init(), Notification.init()]);
  const ownerMail = `pat.publish.${process.pid}@example.test`;
  const u = await User.create({ name: 'Pat Publish', email: ownerMail, provider: 'local', emailVerified: true });
  const ws = await Workspace.create({ name: 'Publish team', ownerId: u._id, members: [{ userId: u._id, role: 'owner', joinedAt: new Date() }] });
  await User.updateOne({ _id: u._id }, { $set: { currentWorkspaceId: ws._id } });
  const show = await Project.create({ userId: u._id, workspaceId: ws._id, name: 'Publish show' });
  const take = await Recording.create({ projectId: show._id, name: 'Take', duration: 40, status: 'ready' });
  const exp = await Export.create({
    projectId: show._id, recordingId: take._id, editId: new mongoose.Types.ObjectId(), userId: u._id, name: 'Episode cut', format: 'mp4', kind: 'video', status: 'ready',
    resolution: '1920x1080', durationSec: 40, doc: { format: '16:9', clips: [{ start: 0, end: 40 }] }, files: [{ name: 'cut.mp4', key: 'exports/check/cut.mp4', sizeBytes: 3_000_000, contentType: 'video/mp4' }],
  });
  const acc = await SocialAccount.create({
    workspaceId: ws._id, userId: u._id, platform: 'youtube', externalId: STUB_YOUTUBE.id, name: STUB_YOUTUBE.title,
    accessSealed: seal('stub-youtube-at-900', 'platform-tokens'), refreshSealed: seal('stub-youtube-rt-900', 'platform-tokens'), expiresAt: new Date(Date.now() + 3600_000),
    scopes: PURPOSE_SCOPES.youtube.publish ?? [],
  });
  return { owner: String(u._id), ownerMail, wsId: ws._id as Id, exportId: String(exp._id), accountId: String(acc._id) };
}

/** The real YouTube adapter, reading made-up bytes instead of storage. */
async function realYoutubeWithFakeBytes(): Promise<void> {
  const { platforms } = await import('../platformRegistry');
  const real = platforms.require('youtube');
  platforms.register({ ...real, upload: (post, acc, src, deps) => real.upload(post, acc, src, { ...deps, read: () => async (a: number, b: number) => Buffer.alloc(b - a + 1) }) });
}

async function newPost(ctx: Ctx, title: string, at?: Date): Promise<string> {
  const posts = await import('../posts');
  const when = at ? { when: 'at', scheduledAt: at.toISOString() } : { when: 'now' };
  const [p] = await posts.createPosts(ctx.owner, { source: { kind: 'export', id: ctx.exportId }, ...when, targets: [{ accountId: ctx.accountId, youtube: { title, description: '', madeForKids: false, privacy: 'private' } }] });
  return p.id;
}

const row = async (id: string) => (await import('../../../models/SocialPost')).SocialPost.findById(id).lean<ISocialPost>();
const mails = async (ctx: Ctx, kind: string) => (await import('../../emailOutbox')).readOutbox(outbox, ctx.ownerMail).filter((m) => m.kind === kind);
const lines = async (ctx: Ctx, kind: string) => (await import('../../../models/Notification')).Notification.countDocuments({ userId: new mongoose.Types.ObjectId(ctx.owner), kind });

/** Turns until the post settles (published / failed / held), as the queue would. */
async function turns(id: string, max = 8): Promise<ISocialPost | null> {
  const { runPost } = await import('../runPost');
  for (let i = 0; i < max; i++) {
    const next = await runPost(id);
    if (next === null) break;
    await pause(Math.min(next, 50));
  }
  return row(id);
}

async function transientRetries(ctx: Ctx): Promise<void> {
  const { setStubFault } = await import('../stub/fakePlatforms');
  const { runPost } = await import('../runPost');
  setStubFault('youtube', 'transient', { count: 1 });
  const id = await newPost(ctx, 'Transient');
  const wait = await runPost(id);
  const mid = await row(id);
  check(typeof wait === 'number' && wait > 0 && wait < 1000, 'transient: tried again soon (scaled wait)', wait);
  check(mid?.status === 'uploading' && Boolean(mid.nextTryAt) && /YouTube/.test(mid.error ?? ''), 'transient: still on its way, with the reason and the retry time', mid);
  const done = await turns(id);
  check(done?.status === 'published' && !done.nextTryAt && !done.error, 'transient: went out on the retry', done);
  check((await lines(ctx, 'post_failed')) === 0, 'transient: no failure alert for a retry that worked');
}

async function expiredHolds(ctx: Ctx): Promise<{ held: string; later: string; cancelled: string }> {
  const { setStubFault } = await import('../stub/fakePlatforms');
  const { SocialAccount } = await import('../../../models/SocialAccount');
  // The access token is near its end, so Cue refreshes first; the refresh is refused (expired sign-in).
  await SocialAccount.updateOne({ _id: ctx.accountId }, { $set: { expiresAt: new Date(Date.now() + 60_000) } });
  setStubFault('youtube', 'expired');
  const held = await newPost(ctx, 'Held');
  const later = await newPost(ctx, 'Later', new Date(Date.now() + 3 * 3600_000));
  const cancelled = await newPost(ctx, 'Cancelled while held');
  const r = await turns(held);
  const acc = await SocialAccount.findById(ctx.accountId).lean<{ status: string; lastError?: string; lostAt?: Date }>();
  check(r?.status === 'waiting' && r.hold === 'reconnect' && r.attempts === 1 && r.failure?.kind === 'reconnect' && /reconnect YouTube/.test(r.error ?? ''), 'expired: the post is held, not failed', r);
  check(acc?.status === 'reconnect' && Boolean(acc.lostAt) && Boolean(acc.lastError), 'expired: the account needs reconnecting, with the reason', acc);
  check((await lines(ctx, 'account_reconnect')) === 1 && (await mails(ctx, 'notify_account_reconnect')).length === 1, 'expired: one inbox line and one email');
  const mail = (await mails(ctx, 'notify_account_reconnect'))[0];
  check(/3 posts are waiting/.test(`${mail?.text ?? ''}`), 'expired: the email says the waiting posts are kept', mail?.text);
  // A second post on the lost account is held at once, without another alert.
  const { SocialPost } = await import('../../../models/SocialPost');
  await SocialPost.updateOne({ _id: later }, { $set: { scheduledAt: new Date(Date.now() - 1000) } });
  const l = await turns(later);
  check(l?.hold === 'reconnect' && (await lines(ctx, 'account_reconnect')) === 1, 'expired: the next post is held too, one alert per loss', l);
  await SocialPost.updateOne({ _id: later }, { $set: { scheduledAt: new Date(Date.now() + 3 * 3600_000) } });
  // A held post the person cancels while the account is lost must stay cancelled after the reconnect.
  await turns(cancelled);
  const posts = await import('../posts');
  check((await row(cancelled))?.hold === 'reconnect', 'cancel: the post was held first');
  check((await posts.removePost(ctx.owner, cancelled)) === 'cancelled', 'cancel: a held post can be cancelled');
  const c = await row(cancelled);
  check(c?.status === 'cancelled' && !c.hold && !c.failure && !c.nextTryAt, 'cancel: cancelling clears the hold', c);
  return { held, later, cancelled };
}

async function reconnectReleases(ctx: Ctx, ids: { held: string; later: string; cancelled: string }): Promise<void> {
  const accounts = await import('../accounts');
  const { stubAuthorizeRedirect } = await import('../stub/fakePlatforms');
  const { releaseHeldPosts } = await import('../reconnectRelease');
  const { SocialAccount } = await import('../../../models/SocialAccount');
  const health = await import('../accountHealth');
  const before = await health.accountHealth(ctx.owner);
  check(before[0]?.state === 'reconnect' && before[0].held === 2, 'health: the account needs a reconnect with 2 held posts', before);
  const { url, bind } = await accounts.startConnect(ctx.owner, 'youtube', 'https://api.cue.test', undefined, ['publish'], 'publish');
  const u = new URL(url);
  check(u.pathname === '/api/social/stub/authorize/youtube', 'reconnect: the fake sign-in page', url);
  const back = stubAuthorizeRedirect('youtube', { state: u.searchParams.get('state') ?? '', redirect_uri: u.searchParams.get('redirect_uri') ?? '' });
  const cb = new URL(back ?? 'https://x.test');
  const r = await accounts.finishConnect('youtube', { code: cb.searchParams.get('code') ?? '', state: cb.searchParams.get('state') ?? '' }, bind);
  check(r.ok && r.back === 'publish', 'reconnect: connected, back to Publish', r);
  const accs = await SocialAccount.find({ workspaceId: ctx.wsId }).lean<Array<{ _id: Id; status: string }>>();
  check(accs.length === 1 && String(accs[0]._id) === ctx.accountId && accs[0].status === 'connected', 'reconnect: the same account row, connected again', accs);
  check((await releaseHeldPosts(ctx.wsId)) === 2, 'reconnect: both held posts released');
  const later = await row(ids.later);
  check(later?.status === 'scheduled' && !later.hold, 'reconnect: a post still in the future waits for its time', later);
  const sent = await turns(ids.held);
  check(sent?.status === 'published' && !sent.failure, 'reconnect: the held post went out', sent);
  check((await releaseHeldPosts(ctx.wsId)) === 0, 'reconnect: nothing released twice');
  const { SocialPost } = await import('../../../models/SocialPost');
  // Even a stray hold left on a cancelled row (written before the fix) is never released or sent.
  await SocialPost.updateOne({ _id: ids.cancelled }, { $set: { hold: 'reconnect' } });
  check((await releaseHeldPosts(ctx.wsId)) === 0, 'cancel: a cancelled post is never released');
  const c = await turns(ids.cancelled);
  check(c?.status === 'cancelled' && !c.url && !c.publishedAt, 'cancel: the cancelled post stays cancelled and is never published', c);
}

async function policyFails(ctx: Ctx): Promise<void> {
  const { setStubFault } = await import('../stub/fakePlatforms');
  const User = (await import('../../../models/User')).default;
  setStubFault('youtube', 'policy');
  const id = await newPost(ctx, 'Refused');
  const r = await turns(id);
  check(r?.status === 'failed' && r.failure?.kind === 'policy' && Boolean(r.error) && !r.hold, 'policy: failed at once with the reason, never retried', r);
  check(r?.attempts === 1, 'policy: one attempt only', r?.attempts);
  const mail = await mails(ctx, 'notify_post_failed');
  check(mail.length === 1 && (mail[0].text ?? '').includes(r?.error ?? '#'), 'policy: the author is emailed the reason', mail.map((m) => m.text));
  await User.updateOne({ _id: ctx.owner }, { $set: { 'notificationPrefs.emailOff': ['post_failed'] } });
  const again = await newPost(ctx, 'Refused again');
  await turns(again);
  check((await lines(ctx, 'post_failed')) === 2 && (await mails(ctx, 'notify_post_failed')).length === 1, 'policy: turned off by email = inbox only');
  setStubFault('youtube', 'none');
}

async function expiryWarns(ctx: Ctx): Promise<void> {
  const { SocialAccount } = await import('../../../models/SocialAccount');
  const { SocialPost } = await import('../../../models/SocialPost');
  const { expiryPass, shouldWarn, connectionEndsAt } = await import('../expiryWatch');
  const health = await import('../accountHealth');
  const now = Date.now();
  check(connectionEndsAt({ hasRefresh: true, expiresAt: new Date(now) }) === null, 'expiry: a refresh with no end never warns');
  check(shouldWarn(new Date(now + 2 * 86_400_000), undefined, now, 7) && !shouldWarn(new Date(now + 9 * 86_400_000), undefined, now, 7), 'expiry: warns inside the window only');
  const ends = new Date(now + 3 * 86_400_000);
  await SocialAccount.updateOne({ _id: ctx.accountId }, { $set: { refreshExpiresAt: ends } });
  await expiryPass(now);
  await expiryPass(now + 60_000);
  check((await lines(ctx, 'account_expiring')) === 1 && (await mails(ctx, 'notify_account_expiring')).length === 1, 'expiry: one warning per end date');
  check((await health.accountHealth(ctx.owner))[0]?.state === 'expiring', 'health: expiring');
  await SocialAccount.updateOne({ _id: ctx.accountId }, { $set: { refreshExpiresAt: new Date(now - 1000) } });
  await expiryPass(now);
  const acc = await SocialAccount.findById(ctx.accountId).lean<{ status: string }>();
  check(acc?.status === 'reconnect' && (await lines(ctx, 'account_reconnect')) === 2, 'expiry: an ended connection needs reconnecting', acc);
  await SocialPost.deleteMany({});
}

async function main(): Promise<void> {
  const redis = await throwawayRedis();
  await openCheckDb('publish-failure');
  try {
    await realYoutubeWithFakeBytes();
    const ctx = await fixtures();
    await transientRetries(ctx);
    const ids = await expiredHolds(ctx);
    await reconnectReleases(ctx, ids);
    await policyFails(ctx);
    await expiryWarns(ctx);
  } finally {
    const q = await import('../../../queues/socialPublishQueue');
    await q.socialPublishQueue.close().catch(() => undefined);
    await closeCheckDb();
    redis.kill();
    fs.rmSync(outbox, { recursive: true, force: true });
  }
  process.stdout.write(`${passed} passed, ${failed} failed\n`);
  process.exit(failed ? 1 : 0);
}

main().catch((e: unknown) => { process.stderr.write(`${(e as Error).stack ?? String(e)}\n`); process.exit(1); });
