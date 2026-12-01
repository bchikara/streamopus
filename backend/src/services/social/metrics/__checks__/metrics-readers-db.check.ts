/**
 * The results sweep for Instagram, Facebook, LinkedIn and X against a local
 * Mongo and a throwaway Redis (a redis-server of its own on a free port,
 * never the shared one) and a throwaway database (dropped at the end).
 * Platform HTTP is stubbed by address.
 *  - each platform's readings land as its own snapshot, only the metrics it gave (none filled with 0);
 *  - Facebook without read_insights still reads likes and comments; "Allow results" names it;
 *  - LinkedIn member and Company Page posts; an older post's id read back from its link;
 *  - LinkedIn not approved on this server: skipped with that sentence, asked again in a week;
 *  - X free plan: skipped with the plan sentence for a week, not counted as a failure; X 429 waits for its reset;
 *  - Meta usage high: the rest wait for Meta's regain time;
 *  - overview keeps every platform separate, ranks a LinkedIn post by impressions, notes reviews and plans;
 *  - the LinkedIn and X polls store platformPostId, also on a retry that only has the link.
 *
 *   run:   npx tsx src/services/social/metrics/__checks__/metrics-readers-db.check.ts
 *   needs: a local mongod on :27017 and redis-server on PATH.
 */
import dotenv from 'dotenv';
dotenv.config();
import { spawn, type ChildProcess } from 'node:child_process';
import net from 'node:net';
import mongoose from 'mongoose';
import { check, finish } from '../../../__checks__/accountSeed';

const DB = `mongodb://localhost:27017/opus-metrics-readers-check-${process.pid}`;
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

interface Net { calls: string[]; xMode: 'ok' | 'plan' | 'limit'; metaUsage: number }

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) => new Response(JSON.stringify(body), { status, headers });

function metaAnswer(url: string, state: Net): Response {
  const u = new URL(url);
  const ids = (u.searchParams.get('ids') ?? '').split(',');
  const fields = u.searchParams.get('fields') ?? '';
  const usage = { 'x-business-use-case-usage': JSON.stringify({ p: [{ call_count: state.metaUsage, estimated_time_to_regain_access: 30 }] }) };
  if (fields.startsWith('like_count')) {
    const ins = { data: [{ name: 'views', values: [{ value: 3000 }] }, { name: 'reach', values: [{ value: 2100 }] }, { name: 'saved', values: [{ value: 40 }] }] };
    return json(Object.fromEntries(ids.map((id) => [id, { like_count: 120, comments_count: 9, ...(fields.includes('insights') ? { insights: ins } : {}) }])), 200, usage);
  }
  return json(Object.fromEntries(ids.map((id) => [id, { likes: { summary: { total_count: 15 } }, comments: { summary: { total_count: 2 } } }])), 200, usage);
}

function linkedinAnswer(url: string): Response {
  if (url.includes('/rest/memberCreatorPostAnalytics')) {
    const type = new URL(url).searchParams.get('queryType');
    const n: Record<string, number> = { IMPRESSION: 8000, MEMBERS_REACHED: 5000, REACTION: 70, COMMENT: 12, RESHARE: 4 };
    return json({ elements: [{ count: n[type ?? ''] }] });
  }
  if (url.includes('/rest/organizationalEntityShareStatistics')) {
    return json({ elements: [{ share: 'urn:li:share:200', totalShareStatistics: { impressionCount: 900, uniqueImpressionsCount: 600, likeCount: 10, commentCount: 1, shareCount: 2, clickCount: 30 } }] });
  }
  if (url.includes('/rest/videos/')) return json({ status: 'AVAILABLE' });
  if (url.endsWith('/rest/posts')) return new Response(null, { status: 201, headers: { 'x-restli-id': 'urn:li:share:300' } });
  return json({ message: `unexpected ${url}` }, 404);
}

function xAnswer(url: string, state: Net): Response {
  if (url.includes('/media/upload?')) return json({ data: { processing_info: { state: 'succeeded' } } });
  if (url.endsWith('/2/tweets')) return json({ data: { id: '777' } }, 201);
  if (state.xMode === 'plan') return json({ title: 'Client Forbidden', reason: 'client-not-enrolled' }, 403);
  if (state.xMode === 'limit') return json({ title: 'Too Many Requests' }, 429, { 'x-rate-limit-reset': String(NOW / 1000 + 600) });
  const ids = (new URL(url).searchParams.get('ids') ?? '').split(',');
  return json({ data: ids.map((id) => ({ id, public_metrics: { impression_count: 4000, like_count: 50, reply_count: 5, retweet_count: 6, quote_count: 0, bookmark_count: 7 } })) });
}

function platformStub(state: Net) {
  return async (url: string): Promise<Response> => {
    state.calls.push(url.split('?')[0]);
    if (url.startsWith('https://graph.facebook.com/')) return metaAnswer(url, state);
    if (url.startsWith('https://api.linkedin.com/')) return linkedinAnswer(url);
    if (url.startsWith('https://api.x.com/')) return xAnswer(url, state);
    return json({ error: { message: `unexpected ${url}` } }, 404);
  };
}

const creds = (id: string) => ({ clientId: id, clientSecret: 's', audited: false });
const config = (postAnalytics: boolean) => ({
  youtube: { ...creds(''), dailyQuota: 10_000, uploadUnits: 1600, metricsReserve: 3400 }, tiktok: creds(''),
  instagram: creds('m'), facebook: creds('m'), metaConfigId: '',
  linkedin: { ...creds('l'), audited: true, orgPosting: true, apiVersion: '202510', postAnalytics }, x: { ...creds('x'), audited: true },
  twitch: creds(''), publicApiUrl: '', frontendUrl: 'https://app.test',
});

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
  const { sealTokens } = await import('../../tokens');
  const { currentWorkspace } = await import('../../../workspaceAccess');
  const uid = new mongoose.Types.ObjectId();
  await User.collection.insertOne({ _id: uid, name: 'Ria Check', email: `readers-${process.pid}@example.test` });
  const ws = (await currentWorkspace(String(uid))).ws;
  const tokens = (scopes: string[]) => sealTokens({ accessToken: 'acc', refreshToken: 'ref', expiresAt: new Date(Date.now() + 3600_000), scopes });
  const acct = async (platform: string, name: string, scopes: string[], extra: Record<string, unknown> = {}) => (await SocialAccount.create({ workspaceId: ws._id, userId: uid, platform, externalId: `${name}-x`, name, ...tokens(scopes), ...extra }))._id as Id;
  const A = {
    ig: await acct('instagram', 'ria.ig', ['instagram_basic', 'instagram_content_publish', 'pages_show_list', 'pages_read_engagement', 'business_management', 'instagram_manage_insights'], { metaPageId: 'pg1' }),
    fb: await acct('facebook', 'Ria Page', ['pages_show_list', 'pages_read_engagement', 'pages_manage_posts', 'business_management'], { metaPageId: 'pg2' }),
    li: await acct('linkedin', 'Ria L', ['openid', 'profile', 'w_member_social', 'w_organization_social', 'r_organization_admin', 'r_member_postAnalytics', 'r_organization_social']),
    x: await acct('x', 'ria_x', ['tweet.read', 'tweet.write', 'users.read', 'media.write', 'offline.access']),
  };
  const base = { workspaceId: ws._id, userId: uid, projectId: new mongoose.Types.ObjectId(), status: 'published', purgeAt: new Date(NOW + 400 * DAY), publishedAt: new Date(NOW - 2 * DAY) };
  const post = async (accountId: Id, platform: string, o: Record<string, unknown>) => (await SocialPost.create({
    ...base, accountId, platform, accountName: platform, source: { kind: 'export', id: new mongoose.Types.ObjectId(), name: `${platform} video` }, ...o,
  }))._id as Id;
  const P = {
    ig: await post(A.ig, 'instagram', { remoteId: 'ig1', platformPostId: 'ig1', instagram: { caption: 'Reel' } }),
    fb: await post(A.fb, 'facebook', { remoteId: 'fb1', platformPostId: 'fb1', facebook: { title: 'Video' } }),
    liMember: await post(A.li, 'linkedin', { platformPostId: 'urn:li:share:100', linkedin: { author: 'member', commentary: 'Post' } }),
    liOrg: await post(A.li, 'linkedin', { url: 'https://www.linkedin.com/feed/update/urn:li:share:200/', linkedin: { author: 'urn:li:organization:9', commentary: 'Page post' } }),
    x: await post(A.x, 'x', { url: 'https://x.com/ria_x/status/555', x: { text: 'Hi' } }),
  };
  return { uid, ws, A, P };
}

type Lean = { metrics?: { nextAt?: Date; error?: string; failures?: number; latest?: Record<string, number> }; platformPostId?: string };

async function run(): Promise<void> {
  const { uid, A, P } = await seed();
  const { SocialPost } = await import('../../../../models/SocialPost');
  const { PostMetricSnapshot } = await import('../../../../models/PostMetrics');
  const { useSweepDeps, sweepMetrics } = await import('../sweep');
  const state: Net = { calls: [], xMode: 'ok', metaUsage: 10 };
  useSweepDeps({ http: platformStub(state), now: NOW, cfg: config(true) });
  const post = async (id: Id) => SocialPost.findById(id).lean<Lean>();
  const snap = async (id: Id) => (await PostMetricSnapshot.findOne({ postId: id }).lean<{ values: Record<string, number>; platform: string }>())?.values;

  const r1 = await sweepMetrics();
  check(r1.read === 5 && r1.failed === 0, 'one pass reads every post of the four platforms', r1);
  check(JSON.stringify(await snap(P.ig)) === JSON.stringify({ likes: 120, comments: 9, views: 3000, reach: 2100, saves: 40 }), 'instagram: likes/comments + insights; shares and watch time not given, so absent', await snap(P.ig));
  check(JSON.stringify(await snap(P.fb)) === JSON.stringify({ likes: 15, comments: 2 }), 'facebook without read_insights: likes and comments only');
  check((await snap(P.liMember))?.impressions === 8000 && (await snap(P.liMember))?.views === undefined, 'linkedin member post: impressions, no views', await snap(P.liMember));
  check((await snap(P.liOrg))?.clicks === 30, 'linkedin page post read by the urn in its link', await snap(P.liOrg));
  check((await snap(P.x))?.impressions === 4000 && (await snap(P.x))?.views === undefined && (await snap(P.x))?.clicks === undefined, 'x post read by the id in its link; no video views or clicks given here', await snap(P.x));
  check((await post(P.x))?.metrics?.nextAt?.getTime() === NOW + 6 * 3600_000, 'two days old: next reading in 6 hours');

  await overviewChecks(String(uid), P);

  // X free plan: a sentence for a week, not a failure counted against the post.
  state.xMode = 'plan';
  await SocialPost.updateOne({ _id: P.x }, { $set: { 'metrics.nextAt': new Date(NOW - 1) } });
  const r2 = await sweepMetrics();
  const xp = await post(P.x);
  check(r2.failed === 0 && xp?.metrics?.failures === 0 && xp.metrics.nextAt?.getTime() === NOW + 7 * DAY && /paid X API plan/.test(xp.metrics.error ?? ''), 'x free plan: said, asked again in a week', { r2, m: xp?.metrics });
  check(xp?.metrics?.latest?.impressions === 4000, 'the last numbers stay');

  state.xMode = 'limit';
  await SocialPost.updateOne({ _id: P.x }, { $set: { 'metrics.nextAt': new Date(NOW - 1) } });
  await sweepMetrics();
  check((await post(P.x))?.metrics?.nextAt?.getTime() === NOW + 600_000, 'x 429: waits for x-rate-limit-reset', (await post(P.x))?.metrics);

  // LinkedIn not approved on this server.
  useSweepDeps({ http: platformStub(state), now: NOW, cfg: config(false) });
  await SocialPost.updateOne({ _id: P.liMember }, { $set: { 'metrics.nextAt': new Date(NOW - 1) } });
  state.calls.length = 0;
  await sweepMetrics();
  const lp = await post(P.liMember);
  check(!state.calls.some((c) => c.includes('linkedin')) && lp?.metrics?.nextAt?.getTime() === NOW + 7 * DAY && /approve/.test(lp.metrics.error ?? ''), 'linkedin not approved: no call, said, a week later', lp?.metrics);

  // Meta usage high: two Instagram batches, the second waits for Meta.
  state.metaUsage = 90;
  const SP = SocialPost;
  const wsId = (await SP.findById(P.ig))?.workspaceId;
  const many = await Promise.all(Array.from({ length: 55 }, (_, i) => SP.create({
    workspaceId: wsId, userId: uid, accountId: A.ig, platform: 'instagram', accountName: 'ria.ig', projectId: new mongoose.Types.ObjectId(),
    status: 'published', publishedAt: new Date(NOW - DAY), platformPostId: `igm${i}`, source: { kind: 'export', id: new mongoose.Types.ObjectId(), name: 'r' },
  })));
  await sweepMetrics();
  const waited = await SP.countDocuments({ _id: { $in: many.map((m) => m._id) }, 'metrics.nextAt': new Date(NOW + 30 * 60_000) });
  check(waited === 5, 'meta usage at 90%: the 5 left wait for Meta’s regain time', waited);

  await pollChecks(A.li, A.x);
}

async function overviewChecks(uid: string, P: Record<string, Id>): Promise<void> {
  const { overview } = await import('../insights');
  const o = await overview(uid, { from: '2026-11-25', to: '2026-12-01' });
  const by = (p: string) => o.totals.find((t) => t.platform === p);
  check(by('instagram')?.values.views === 3000 && by('x')?.values.impressions === 4000 && by('linkedin')?.values.impressions === 8900, 'overview: totals per platform, never added across', o.totals);
  check(by('facebook')?.values.views === undefined, 'facebook views absent (not given without read_insights), never 0');
  const li = o.top.find((t) => String(t.id) === String(P.liMember));
  check(Boolean(li) && o.top.indexOf(li as typeof o.top[number]) < o.top.findIndex((t) => t.platform === 'instagram'), 'a LinkedIn post ranks by its impressions', o.top.map((t) => [t.platform, t.gain.views, t.gain.impressions]));
  const fb = o.platforms.find((p) => p.platform === 'facebook');
  check(fb?.reconnect.includes('Ria Page') === true && fb.metrics.views === 'needs-reconnect' && fb.metrics.likes === 'available' && fb.metrics.saves === 'not-given', 'facebook: Allow results names the Page', fb);
  const x = o.platforms.find((p) => p.platform === 'x');
  check(x?.ready === true && x.reconnect.length === 0 && /paid X API plan/.test(x.note ?? ''), 'x: ready, nothing to allow, plan noted calmly', x);
}

/** The polls keep the post id for results, including a retry that only has the link. */
async function pollChecks(li: Id, xAcc: Id): Promise<void> {
  const { SocialPost } = await import('../../../../models/SocialPost');
  const { accountById, tokenDepsFor } = await import('../../accounts');
  const { pollLinkedin, pollX } = await import('../../lxSteps');
  const state: Net = { calls: [], xMode: 'ok', metaUsage: 0 };
  const http = platformStub(state);
  const mk = async (accountId: Id, platform: string, o: Record<string, unknown>) => SocialPost.create({
    workspaceId: new mongoose.Types.ObjectId(), userId: new mongoose.Types.ObjectId(), accountId, platform, accountName: platform, projectId: new mongoose.Types.ObjectId(),
    status: 'processing', source: { kind: 'export', id: new mongoose.Types.ObjectId(), name: 'v' }, ...o,
  });
  const liAcc = (await accountById(li))!;
  const lp = await mk(li, 'linkedin', { remoteId: 'urn:li:video:1', linkedin: { author: 'member', commentary: 'Hi', title: 'T' } });
  const r1 = await pollLinkedin(lp, liAcc, { http, tokens: tokenDepsFor(liAcc, http) });
  const saved = await SocialPost.findById(lp._id).lean<Lean>();
  check(r1.state === 'published' && r1.postId === 'urn:li:share:300' && saved?.platformPostId === 'urn:li:share:300', 'linkedin poll: post id returned and saved with the link', { r1, saved });
  const again = await pollLinkedin({ ...lp.toObject(), url: 'https://www.linkedin.com/feed/update/urn:li:share:300/' } as typeof lp, liAcc, { http, tokens: tokenDepsFor(liAcc, http) });
  check(again.state === 'published' && again.postId === 'urn:li:share:300', 'linkedin retry with only the link: id still returned', again);
  const xa = (await accountById(xAcc))!;
  const xp = await mk(xAcc, 'x', { remoteId: 'media9', x: { text: 'Hi' } });
  const r2 = await pollX(xp, xa, { http, tokens: tokenDepsFor(xa, http) });
  check(r2.state === 'published' && r2.postId === '777' && (await SocialPost.findById(xp._id).lean<Lean>())?.platformPostId === '777', 'x poll: post id returned and saved', r2);
}

main().catch(async (e: unknown) => {
  process.stdout.write(`FAIL ${(e as Error).stack ?? String(e)}\n`);
  await mongoose.connection.dropDatabase().catch(() => undefined);
  process.exit(1);
});
