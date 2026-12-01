/**
 * The results job end to end against a local Mongo and a throwaway Redis:
 * a redis-server of its own on a free port (never the shared one) and a
 * throwaway database (dropped at the end). Platform HTTP is stubbed.
 *  - the repeatable job is registered (every 15 min, backoff) and a queued pass runs the sweep;
 *  - readings land as one snapshot per post per day; old posts get their take and clip score filled;
 *  - next readings by age; TikTok without video.list or without a public id are skipped with a reason;
 *  - YouTube units go into the shared daily ledger, Analytics calls under their own key;
 *  - the uploads' reserve holds results until the reset; a failing platform backs off per post;
 *  - the clip outcome freezes its week-one numbers;
 *  - overview, post trend, recording rollup and scoring read it back, per platform;
 *  - results are in the data download and go with the post, the account and the workspace.
 *
 *   run:   npx tsx src/services/social/metrics/__checks__/metrics-db.check.ts
 *   needs: a local mongod on :27017 and redis-server on PATH.
 */
import dotenv from 'dotenv';
dotenv.config();
import { spawn, type ChildProcess } from 'node:child_process';
import net from 'node:net';
import mongoose from 'mongoose';
import { check, finish } from '../../../__checks__/accountSeed';

const DB = `mongodb://localhost:27017/opus-metrics-check-${process.pid}`;
const NOW = Date.UTC(2026, 11, 1, 12);
const DAY = 86_400_000;
type Id = mongoose.Types.ObjectId;

async function freePort(): Promise<number> {
  return new Promise((resolve) => {
    const s = net.createServer();
    s.listen(0, '127.0.0.1', () => { const p = (s.address() as net.AddressInfo).port; s.close(() => resolve(p)); });
  });
}

async function startRedis(): Promise<{ proc: ChildProcess; port: number }> {
  const port = await freePort();
  const proc = spawn('redis-server', ['--port', String(port), '--bind', '127.0.0.1', '--save', '', '--appendonly', 'no'], { stdio: 'ignore' });
  for (let i = 0; i < 50; i++) {
    const up = await new Promise<boolean>((resolve) => {
      const c = net.connect(port, '127.0.0.1', () => { c.end(); resolve(true); });
      c.on('error', () => resolve(false));
    });
    if (up) return { proc, port };
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('redis-server did not start');
}

/** Answers by address: YouTube statistics and analytics, TikTok video query. */
function platformStub(state: { tiktokDown: boolean; calls: string[] }) {
  return async (url: string, init?: RequestInit): Promise<Response> => {
    state.calls.push(url.split('?')[0]);
    const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
    if (url.includes('/youtube/v3/videos?part=statistics')) {
      const ids = (new URL(url).searchParams.get('id') ?? '').split(',');
      return json({ items: ids.map((id) => ({ id, statistics: { viewCount: id === 'yt1' ? '1200' : '300', likeCount: '40', commentCount: '6' } })) });
    }
    if (url.startsWith('https://youtubeanalytics.googleapis.com/')) {
      return json({ columnHeaders: ['video', 'estimatedMinutesWatched', 'averageViewDuration', 'shares', 'subscribersGained'].map((name) => ({ name })), rows: [['yt1', 600, 30, 9, 4], ['yt2', 100, 20, 1, 0]] });
    }
    if (url.includes('/v2/video/query/')) {
      if (state.tiktokDown) return json({ error: { code: 'internal_error' } }, 500);
      const ids = (JSON.parse(String(init?.body)) as { filters: { video_ids: string[] } }).filters.video_ids;
      return json({ data: { videos: ids.map((id) => ({ id, view_count: 5000, like_count: 300, comment_count: 20, share_count: 15 })) }, error: { code: 'ok' } });
    }
    return json({ error: { message: `unexpected ${url}` } }, 404);
  };
}

async function main(): Promise<void> {
  const redis = await startRedis();
  process.env.REDIS_HOST = '127.0.0.1';
  process.env.REDIS_PORT = String(redis.port);
  await mongoose.connect(DB);
  try {
    await run();
  } finally {
    await mongoose.connection.dropDatabase().catch(() => undefined);
    redis.proc.kill('SIGKILL');
  }
  finish();
}

async function seed() {
  const User = (await import('../../../../models/User')).default;
  const { SocialAccount } = await import('../../../../models/SocialAccount');
  const { SocialPost } = await import('../../../../models/SocialPost');
  const { Clip } = await import('../../../../models/Clip');
  const { sealTokens } = await import('../../tokens');
  const { currentWorkspace } = await import('../../../workspaceAccess');
  const uid = new mongoose.Types.ObjectId();
  await User.collection.insertOne({ _id: uid, name: 'Sam Check', email: `metrics-${process.pid}@example.test` });
  const ws = (await currentWorkspace(String(uid))).ws;
  const tokens = (scopes: string[]) => sealTokens({ accessToken: 'acc', refreshToken: 'ref', expiresAt: new Date(Date.now() + 3600_000), scopes });
  const acct = async (platform: string, name: string, scopes: string[]) => (await SocialAccount.create({ workspaceId: ws._id, userId: uid, platform, externalId: `${name}-x`, name, ...tokens(scopes) }))._id;
  const yt = await acct('youtube', 'Sam TV', ['https://www.googleapis.com/auth/youtube.upload', 'https://www.googleapis.com/auth/youtube.readonly', 'https://www.googleapis.com/auth/yt-analytics.readonly']);
  const tt = await acct('tiktok', 'sam.tt', ['user.info.basic', 'video.upload', 'video.publish', 'video.list']);
  const ttOld = await acct('tiktok', 'sam.old', ['user.info.basic', 'video.upload', 'video.publish']);
  const recordingId = new mongoose.Types.ObjectId();
  const clipId = new mongoose.Types.ObjectId();
  await Clip.collection.insertOne({ _id: clipId, recordingId, score: 80, signals: { paceRatio: 1.2, hookCount: 2 }, userId: uid });
  const base = { workspaceId: ws._id, userId: uid, projectId: new mongoose.Types.ObjectId(), status: 'published', purgeAt: new Date(NOW + 400 * DAY) };
  const post = async (o: Record<string, unknown>) => (await SocialPost.create({ ...base, ...o }))._id as Id;
  const P = {
    ytClip: await post({ accountId: yt, platform: 'youtube', accountName: 'Sam TV', remoteId: 'yt1', source: { kind: 'clip', id: clipId, name: 'Best bit' }, youtube: { title: 'Best bit' }, publishedAt: new Date(NOW - 0.5 * DAY) }),
    ytExport: await post({ accountId: yt, platform: 'youtube', accountName: 'Sam TV', remoteId: 'yt2', recordingId, source: { kind: 'export', id: new mongoose.Types.ObjectId(), name: 'Episode' }, youtube: { title: 'Episode 1' }, publishedAt: new Date(NOW - 10 * DAY) }),
    tt: await post({ accountId: tt, platform: 'tiktok', accountName: 'sam.tt', remoteId: 'pub1', platformPostId: 'tt1', recordingId, source: { kind: 'export', id: new mongoose.Types.ObjectId(), name: 'Short' }, tiktok: { caption: 'Short one' }, publishedAt: new Date(NOW - DAY) }),
    ttNoScope: await post({ accountId: ttOld, platform: 'tiktok', accountName: 'sam.old', remoteId: 'pub2', platformPostId: 'tt2', source: { kind: 'export', id: new mongoose.Types.ObjectId(), name: 'Old' }, publishedAt: new Date(NOW - DAY) }),
    ttNoId: await post({ accountId: tt, platform: 'tiktok', accountName: 'sam.tt', remoteId: 'pub3', source: { kind: 'export', id: new mongoose.Types.ObjectId(), name: 'Private' }, publishedAt: new Date(NOW - DAY) }),
    waiting: await post({ accountId: yt, platform: 'youtube', accountName: 'Sam TV', status: 'scheduled', source: { kind: 'export', id: new mongoose.Types.ObjectId(), name: 'Later' } }),
  };
  return { uid, ws, P, recordingId, clipId };
}

async function run(): Promise<void> {
  const { uid, ws, P, recordingId, clipId } = await seed();
  const { SocialPost } = await import('../../../../models/SocialPost');
  const { ApiQuota } = await import('../../../../models/SocialPost');
  const { PostMetricSnapshot, ClipOutcome } = await import('../../../../models/PostMetrics');
  const { useSweepDeps, sweepMetrics } = await import('../sweep');
  const { socialMetricsQueue, startMetricsSweep, SWEEP_EVERY_MS } = await import('../../../../queues/socialMetricsQueue');
  const { mongoQuotaStore } = await import('../../quotaStore');
  const { pacificDay, nextReset } = await import('../../quota');
  const cfg = {
    youtube: { clientId: 'c', clientSecret: 's', audited: false, dailyQuota: 10_000, uploadUnits: 1600, metricsReserve: 3400 },
    tiktok: { clientId: 'k', clientSecret: 's', audited: false },
    instagram: { clientId: '', clientSecret: '', audited: false }, facebook: { clientId: '', clientSecret: '', audited: false }, metaConfigId: '',
    linkedin: { clientId: '', clientSecret: '', audited: false, orgPosting: false, apiVersion: '202510' }, x: { clientId: '', clientSecret: '', audited: false },
    twitch: { clientId: '', clientSecret: '', audited: false }, publicApiUrl: '', frontendUrl: 'https://app.test',
  };
  const net = { tiktokDown: false, calls: [] as string[] };
  useSweepDeps({ http: platformStub(net), now: NOW, cfg });
  const day = pacificDay(NOW);
  const post = async (id: Id) => SocialPost.findById(id).lean<{ metrics?: { nextAt?: Date; error?: string; failures?: number; latest?: Record<string, number> }; clipScore?: number; recordingId?: Id }>();

  await startMetricsSweep();
  const rep = await socialMetricsQueue.getRepeatableJobs();
  check(rep.length === 1 && Number(rep[0].every) === SWEEP_EVERY_MS && SWEEP_EVERY_MS === 900_000, 'repeatable job every 15 min', rep);

  const job = await socialMetricsQueue.add({}, { attempts: 3, backoff: { type: 'exponential', delay: 1000 } });
  const r1 = (await job.finished()) as { read: number; failed: number; deferred: number };
  check(r1.read === 3 && r1.failed === 0 && r1.deferred === 2, 'queued pass: 3 read, 2 skipped with a reason', r1);
  check((await PostMetricSnapshot.countDocuments({ workspaceId: ws._id })) === 3, 'one snapshot per read post');
  const s1 = await PostMetricSnapshot.findOne({ postId: P.ytClip }).lean<{ day: string; values: Record<string, number> }>();
  check(s1?.day === '2026-12-01' && s1.values.views === 1200 && s1.values.watchMinutes === 600 && s1.values.subscribersGained === 4, 'youtube snapshot: statistics + analytics', s1);
  const c1 = await post(P.ytClip);
  check(c1?.clipScore === 80 && String(c1.recordingId) === String(recordingId), 'old clip post backfilled with its score and take', c1);
  check(c1?.metrics?.nextAt?.getTime() === NOW + 3600_000, 'half a day old: next reading in an hour');
  check((await post(P.ytExport))?.metrics?.nextAt?.getTime() === NOW + DAY, 'ten days old: next reading in a day');
  check(/Reconnect sam.old/.test((await post(P.ttNoScope))?.metrics?.error ?? ''), 'tiktok without video.list: reconnect reason');
  check(/public id/.test((await post(P.ttNoId))?.metrics?.error ?? ''), 'tiktok without a post id: reason');
  check((await post(P.waiting))?.metrics === undefined, 'unpublished post untouched');
  const units = (await ApiQuota.findById(`youtube:${day}`).lean<{ units: number }>())?.units;
  const ana = (await ApiQuota.findById(`youtube-analytics:${day}`).lean<{ units: number }>())?.units;
  check(units === 1 && ana === 1, 'ledger: 1 Data API unit for 2 videos, 1 Analytics call', { units, ana });
  const out1 = await ClipOutcome.findById(P.ytClip).lean<{ predictedScore: number; at7d?: unknown; latest: { views: number }; signals?: { hookCount: number } }>();
  check(out1?.predictedScore === 80 && out1.latest.views === 1200 && !out1.at7d && out1.signals?.hookCount === 2, 'clip outcome written, no week-one numbers yet', out1);

  net.calls.length = 0;
  const r2 = await sweepMetrics();
  check(r2.read === 0 && net.calls.length === 0, 'nothing due: no platform calls', { r2, calls: net.calls });

  // The uploads' reserve: 6,700 of 10,000 used, so one more unit would eat into the 3,400 kept for uploads.
  await mongoQuotaStore.add(day, 6_600 - (units ?? 0) + 100);
  await SocialPost.updateOne({ _id: P.ytExport }, { $set: { 'metrics.nextAt': new Date(NOW - 1) } });
  const r3 = await sweepMetrics();
  const held = await post(P.ytExport);
  check(r3.deferred === 1 && held?.metrics?.nextAt?.getTime() === nextReset(NOW).getTime() + 5 * 60_000 && /uploads go first/.test(held.metrics.error ?? ''), 'reserve: results wait for the reset', { r3, held: held?.metrics });

  net.tiktokDown = true;
  await SocialPost.updateOne({ _id: P.tt }, { $set: { 'metrics.nextAt': new Date(NOW - 1) } });
  const r4 = await sweepMetrics();
  const down = await post(P.tt);
  check(r4.failed === 1 && down?.metrics?.failures === 1 && down.metrics.nextAt?.getTime() === NOW + 15 * 60_000, 'platform down: this post backs off 15 min', down?.metrics);
  check(down?.metrics?.latest?.views === 5000, 'a failed reading keeps the last totals');

  // A week later: the clip's week-one numbers freeze.
  await SocialPost.updateOne({ _id: P.ytClip }, { $set: { publishedAt: new Date(NOW - 8 * DAY), 'metrics.nextAt': new Date(NOW - 1) } });
  await ApiQuota.deleteMany({});
  await sweepMetrics();
  const out2 = await ClipOutcome.findById(P.ytClip).lean<{ at7d?: { views: number }; at7dDay?: string }>();
  check(out2?.at7d?.views === 1200 && out2.at7dDay === '2026-12-01', 'week-one numbers frozen', out2);

  await readBack(String(uid), P, recordingId, clipId);
  await deletion(uid, ws._id as Id, P);
}

async function readBack(uid: string, P: Record<string, Id>, recordingId: Id, clipId: Id): Promise<void> {
  const { PostMetricSnapshot } = await import('../../../../models/PostMetrics');
  const { overview, postDetail, recordingRollup, scoringInsight } = await import('../insights');
  // An earlier reading for the export, so its range gain is a difference.
  await PostMetricSnapshot.updateOne({ postId: P.ytExport, day: '2026-11-25' }, { $set: { values: { views: 100, likes: 10, comments: 1 }, workspaceId: (await PostMetricSnapshot.findOne({ postId: P.ytExport }))?.workspaceId, userId: new mongoose.Types.ObjectId(uid), accountId: new mongoose.Types.ObjectId(), platform: 'youtube', takenAt: new Date(), expiresAt: new Date(NOW + DAY) } }, { upsert: true });
  const o = await overview(uid, { from: '2026-11-26', to: '2026-12-01' });
  const yt = o.totals.find((t) => t.platform === 'youtube');
  const tt = o.totals.find((t) => t.platform === 'tiktok');
  // The export: 300 now minus 100 on 11-25 = 200. The clip (8 days old, first read today) counts from that reading: 0, partial.
  check(yt?.values.views === 200 && yt.partial === 2 && tt?.values.views === 5000 && tt.partial === 0, 'overview: per-platform views, never summed together; partial counted', o.totals);
  check(yt?.values.watchMinutes === 100 && tt?.values.watchMinutes === undefined, 'tiktok watch time absent, not zero');
  check(o.platforms.find((p) => p.platform === 'instagram')?.ready === false && o.platforms.find((p) => p.platform === 'tiktok')?.reconnect.includes('sam.old') === true, 'other platforms not ready; reconnect named');
  check(o.top[0]?.platform === 'tiktok' && o.top[0].gain.views === 5000, 'top posts ranked by views gained', o.top.map((t) => [t.title, t.gain.views]));
  const ytSeries = o.series.find((s) => s.platform === 'youtube');
  check(ytSeries?.days.length === 6 && ytSeries.days[5].views !== null, 'daily views series per platform over the range', ytSeries?.days);
  const d = await postDetail(uid, String(P.ytExport));
  check(d.trend.length === 7 && d.trend[0].total.views === 100 && d.trend[6].total.views === 300 && Math.round(d.trend[6].gain.views ?? 0) === 33, 'post trend: totals per day, gains shared over the gap', d.trend.map((t) => [t.day, t.total.views, t.gain.views]));
  const roll = await recordingRollup(uid, String(recordingId));
  check(roll.byPlatform.length === 2 && roll.byPlatform.find((b) => b.platform === 'youtube')?.clips === 1 && roll.posts.length === 3, 'recording rollup: clip and export per platform', roll.byPlatform);
  const sc = await scoringInsight(uid);
  const ytScore = sc.platforms.find((p) => p.platform === 'youtube');
  check(ytScore?.n === 1 && ytScore.points[0].score === 80 && /Not enough yet: 1 of 8/.test(ytScore.sentence) && String(clipId).length === 24, 'scoring: one clip with a week, not enough to judge', sc);
}

async function deletion(uid: Id, wsId: Id, P: Record<string, Id>): Promise<void> {
  const { PostMetricSnapshot, ClipOutcome } = await import('../../../../models/PostMetrics');
  const { SECTIONS } = await import('../../../accountExportSections');
  const { removePost, deletePostsOf } = await import('../../posts');
  const { deleteMetricsOf } = await import('../cleanup');
  const ctx = { uid, projectIds: [], recordingIds: [], transcriptIds: [], sessionIds: [] };
  const count = async (name: string) => { let n = 0; const rows = await SECTIONS.find((s) => s.name === name)!.rows(ctx); for await (const _ of rows as AsyncIterable<unknown>) n++; return n; };
  check((await count('postResults')) === 4 && (await count('clipResults')) === 1, 'data download has results and clip outcomes');
  await removePost(String(uid), String(P.ytClip));
  check((await PostMetricSnapshot.countDocuments({ postId: P.ytClip })) === 0 && !(await ClipOutcome.findById(P.ytClip)), 'removing a post removes its results');
  await deleteMetricsOf({ workspaceIds: [wsId] });
  check((await PostMetricSnapshot.countDocuments({ workspaceId: wsId })) === 0, 'removing the workspace removes its results');
  await PostMetricSnapshot.create({ postId: P.tt, workspaceId: new mongoose.Types.ObjectId(), userId: uid, accountId: new mongoose.Types.ObjectId(), platform: 'tiktok', day: '2026-12-02', takenAt: new Date(), values: { views: 1 }, expiresAt: new Date(NOW + DAY) });
  await deletePostsOf(uid);
  check((await PostMetricSnapshot.countDocuments({ userId: uid })) === 0, 'deleting the account removes its results');
}

main().catch(async (e: unknown) => {
  process.stdout.write(`FAIL ${(e as Error).stack ?? String(e)}\n`);
  await mongoose.connection.dropDatabase().catch(() => undefined);
  process.exit(1);
});
