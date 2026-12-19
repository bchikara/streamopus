/**
 * Drips (tracker social-crosspost-drip) against a real local Mongo and a real Bull queue:
 * - planning puts 5 clips into a week of posting times, spread out, one a day per account, posting nothing;
 * - scheduling makes one post per clip and account (TikTok an inbox draft), with each platform's caption;
 * - a resent Schedule makes no second drip; viewers cannot plan; a busy TikTok day is skipped;
 * - editing moves a clip's posts and changes a caption; cancelling cancels every waiting post.
 * The pure planner (spread, caps, checks of reviewed times) is pinned first.
 *
 *   run:   npx tsx src/services/social/__checks__/drip-db.check.ts
 *   needs: a local mongod; starts its own throwaway redis-server (or uses REDIS_HOST/PORT with a throwaway prefix).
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

async function freePort(): Promise<number> {
  return new Promise((resolve) => { const srv = net.createServer(); srv.listen(0, '127.0.0.1', () => { const port = (srv.address() as net.AddressInfo).port; srv.close(() => resolve(port)); }); });
}

async function throwawayRedis(): Promise<ChildProcess | null> {
  if (spawnSync('redis-server', ['--version']).status !== 0) return null;
  const port = await freePort();
  const child = spawn('redis-server', ['--port', String(port), '--save', '', '--appendonly', 'no'], { stdio: 'ignore' });
  process.env.REDIS_HOST = '127.0.0.1';
  process.env.REDIS_PORT = String(port);
  for (let i = 0; i < 200; i++) {
    if (await new Promise<boolean>((r) => { const s = net.connect(port, '127.0.0.1', () => { s.end(); r(true); }); s.on('error', () => r(false)); })) break;
    await new Promise((r) => setTimeout(r, 100));
  }
  return child;
}

process.env.MONGODB_URI = checkDbUri('drip');
process.env.JWT_SECRET ??= 'check-only-secret';
process.env.JWT_REFRESH_SECRET ??= 'check-only-refresh-secret';
process.env.SOCIAL_TOKEN_SECRET = 'check-only-social-token-secret-0123456789';
process.env.YOUTUBE_CLIENT_ID = 'check-client';
process.env.YOUTUBE_CLIENT_SECRET = 'check-secret';
process.env.TIKTOK_CLIENT_KEY = 'check-client';
process.env.TIKTOK_CLIENT_SECRET = 'check-secret';
process.env.SOCIAL_QUEUE_PREFIX = `cue-check-drip-${process.pid}`;
process.env.EMAIL_MODE = 'outbox';

import mongoose from 'mongoose';

const DAY = 86_400_000;

async function pure(): Promise<void> {
  const { planDrip, checkDripTimes } = await import('../dripPlan');
  const now = Date.UTC(2026, 11, 7, 6);
  const slots = [0, 1, 2, 3, 4, 5, 6].flatMap((day) => [{ day, minute: 9 * 60 }, { day, minute: 17 * 60 }]);
  const base = { slots, timeZone: 'UTC', now, days: 7, count: 5, perDay: 1, taken: [] as number[] };
  const p = planDrip({ ...base, accounts: [{ id: 'a', platform: 'tiktok', times: [] }] });
  check(p.ok && p.times.length === 5, 'pure: 5 times', p);
  if (p.ok) {
    const days = new Set(p.times.map((t) => Math.floor(t / DAY)));
    check(days.size === 5, 'pure: one a day', p.times);
    check(p.times[4] - p.times[0] >= 4 * DAY, 'pure: spread over the week, not bunched', p.times);
  }
  const busy = Array.from({ length: 15 }, (_, k) => Date.UTC(2026, 11, 7, 10, k));
  const q = planDrip({ ...base, count: 6, accounts: [{ id: 'a', platform: 'tiktok', times: busy }] });
  check(q.ok && !q.times.some((t) => Math.floor(t / DAY) === Math.floor(busy[0] / DAY)), 'pure: a TikTok day at its 15 cap is skipped', q);
  check(!planDrip({ ...base, count: 9, accounts: [{ id: 'a', platform: 'x', times: [] }] }).ok, 'pure: more clips than one-a-day room refuses');
  check(!planDrip({ ...base, slots: [], accounts: [] }).ok, 'pure: no posting times refuses');
  const ok = planDrip({ ...base, count: 9, perDay: 2, accounts: [{ id: 'a', platform: 'youtube', times: [] }] });
  check(ok.ok, 'pure: two a day makes room', ok);
  const o = { now, perDay: 1, taken: [now + DAY], accounts: [{ id: 'a', platform: 'x', times: [] }], timeZone: 'UTC', maxAt: now + 120 * DAY };
  check(checkDripTimes([now + DAY], o) !== null, 'pure: a held time is refused');
  check(checkDripTimes([now + 2 * DAY, now + 2 * DAY + 3600_000], o) !== null, 'pure: two on one day over per-day refused');
  check(checkDripTimes([now - 1000], o) !== null, 'pure: a past time refused');
  check(checkDripTimes([now + 2 * DAY, now + 3 * DAY], o) === null, 'pure: good times pass');
}

type Id = mongoose.Types.ObjectId;

async function fixtures(): Promise<{ owner: string; viewer: string; yt: string; tt: string; clips: string[]; wsId: Id }> {
  const User = (await import('../../../models/User')).default;
  const { Workspace } = await import('../../../models/Workspace');
  const { Project, Recording } = await import('../../../models/Project');
  const { Clip } = await import('../../../models/Clip');
  const { SocialAccount } = await import('../../../models/SocialAccount');
  const { SocialPost } = await import('../../../models/SocialPost');
  const { DripCampaign } = await import('../../../models/DripCampaign');
  const { PostingSchedule } = await import('../../../models/PostingSchedule');
  const { seal } = await import('../../../utils/secretBox');
  await Promise.all([SocialPost.init(), DripCampaign.init()]);
  const mk = (name: string, email: string) => User.create({ name, email, provider: 'local', emailVerified: true });
  const users = await Promise.all([mk('Dee Drip', `dee.drip.${process.pid}@example.test`), mk('Vic Drip', `vic.drip.${process.pid}@example.test`)]);
  const ids = users.map((u) => u._id as Id);
  const ws = await Workspace.create({ name: 'Drip team', ownerId: ids[0], members: [{ userId: ids[0], role: 'owner', joinedAt: new Date() }, { userId: ids[1], role: 'viewer', joinedAt: new Date() }] });
  await User.updateMany({ _id: { $in: ids } }, { $set: { currentWorkspaceId: ws._id } });
  const show = await Project.create({ userId: ids[0], workspaceId: ws._id, name: 'Drip show' });
  const take = await Recording.create({ projectId: show._id, name: 'Take 1', duration: 600, status: 'ready' });
  // Straight into the collection: the detector's own fields (signals, score) do not matter here.
  const clips = await Promise.all([0, 1, 2, 3, 4].map(async (k) => ({ _id: (await (Clip as mongoose.Model<unknown>).collection.insertOne({
    recordingId: take._id, projectId: show._id, userId: ids[0], title: `Moment ${k + 1}`, transcript: `This is moment number ${k + 1} about launching creators.`,
    startSec: k * 60, endSec: k * 60 + 30, status: 'ready', s3Key: `clips/check/${k}.mp4`, size: 2_000_000, aspectRatio: '9:16', score: 70,
  })).insertedId })));
  const tokens = { accessSealed: seal('fake-access', 'platform-tokens'), refreshSealed: seal('fake-refresh', 'platform-tokens'), expiresAt: new Date(Date.now() + 3600_000) };
  const yt = await SocialAccount.create({ workspaceId: ws._id, userId: ids[0], platform: 'youtube', externalId: `UC-drip-${process.pid}`, name: 'Drip channel', ...tokens, scopes: ['https://www.googleapis.com/auth/youtube.upload'] });
  const tt = await SocialAccount.create({ workspaceId: ws._id, userId: ids[0], platform: 'tiktok', externalId: `tt-drip-${process.pid}`, name: 'Drip TikTok', ...tokens, scopes: ['user.info.basic', 'video.upload'] });
  await PostingSchedule.create({ workspaceId: ws._id, userId: ids[0], timeZone: 'UTC', slots: [0, 1, 2, 3, 4, 5, 6].flatMap((day) => [{ day, minute: 9 * 60 }, { day, minute: 17 * 60 }]) });
  return { owner: String(ids[0]), viewer: String(ids[1]), yt: String(yt._id), tt: String(tt._id), clips: clips.map((c) => String((c as { _id: unknown })._id)), wsId: ws._id as Id };
}

async function flow(f: Awaited<ReturnType<typeof fixtures>>): Promise<void> {
  const D = await import('../drip');
  const { SocialPost } = await import('../../../models/SocialPost');
  const { DripCampaign } = await import('../../../models/DripCampaign');
  const body = { clips: f.clips, accountIds: [f.yt, f.tt], days: 7, perDay: 1 };
  const refused = await D.planForDrip(f.viewer, body).then(() => null, (e: Error) => e.message);
  check(Boolean(refused && /Viewers/.test(refused)), 'viewers cannot plan', refused);
  const plan = await D.planForDrip(f.owner, body);
  check(plan.items.length === 5 && (await SocialPost.countDocuments({ workspaceId: f.wsId })) === 0, 'plan: 5 times, nothing posted');
  const times = plan.items.map((i) => Date.parse(i.at));
  check(new Set(times.map((t) => Math.floor(t / DAY))).size === 5 && times[4] - times[0] >= 3 * DAY, 'plan: spread over the week', plan.items.map((i) => i.at));
  check(plan.items.every((i) => i.captions.youtube && typeof i.captions.tiktok === 'string'), 'plan: a caption per platform', plan.items[0].captions);
  const items = plan.items.map((i, k) => ({ ...i, captions: k === 0 ? { ...i.captions, tiktok: 'Custom TikTok words #cue' } : i.captions }));
  const key = `drip-key-${process.pid}`;
  const drip = await D.createDrip(f.owner, { ...body, items, requestKey: key });
  const again = await D.createDrip(f.owner, { ...body, items, requestKey: key });
  check(again.id === drip.id && (await DripCampaign.countDocuments({ workspaceId: f.wsId })) === 1, 'a resent Schedule makes no second drip');
  const posts = await SocialPost.find({ dripId: drip.id });
  check(posts.length === 10 && posts.every((p) => p.status === 'scheduled'), '10 scheduled posts (5 clips x 2 accounts)', posts.map((p) => p.status));
  const tt0 = posts.find((p) => p.platform === 'tiktok' && String(p.source.id) === f.clips[0]);
  check(tt0?.tiktok?.caption === 'Custom TikTok words #cue' && tt0?.tiktok?.mode === 'inbox', 'TikTok: the edited caption, as an inbox draft', tt0?.tiktok);
  const moved = new Date(Date.parse(items[0].at) + 2 * 3600_000).toISOString();
  const edited = await D.editDrip(f.owner, drip.id, { items: [{ clipId: f.clips[0], at: moved, captions: { youtube: 'New YouTube title' } }] });
  const yt0 = await SocialPost.findOne({ dripId: drip.id, platform: 'youtube', 'source.id': f.clips[0] });
  check(yt0?.scheduledAt?.toISOString() === moved && yt0?.youtube?.title === 'New YouTube title', 'edit: time and caption change', yt0?.youtube);
  check(edited.items[0].at === moved, 'edit: the drip shows the new time');
  const r = await D.cancelDrip(f.owner, drip.id);
  check(r.cancelled === 10, 'cancel: every waiting post cancelled', r);
  check((await SocialPost.countDocuments({ dripId: drip.id, status: 'cancelled' })) === 10, 'cancel: rows say cancelled');
  check((await D.listDrips(f.owner)).length === 0, 'cancel: the drip leaves the list');
}

async function main(): Promise<void> {
  const redis = await throwawayRedis();
  await openCheckDb('drip');
  const q = await import('../../../queues/socialPublishQueue');
  try {
    await pure();
    await flow(await fixtures());
  } finally {
    await q.socialPublishQueue.obliterate({ force: true }).catch(() => undefined);
    await q.socialPublishQueue.close().catch(() => undefined);
    await closeCheckDb();
    redis?.kill();
  }
  process.stdout.write(`drip: ${passed} passed, ${failed} failed\n`);
  process.exit(failed ? 1 : 0);
}

main().catch((error: unknown) => { process.stderr.write(`${(error as Error).stack ?? String(error)}\n`); process.exit(1); });
