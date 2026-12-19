// Standalone check for reading post results from YouTube and TikTok, with stubbed fetch (no network).
//
//   run (from backend/):  npx tsx src/services/social/metrics/__checks__/metrics-fetch.check.ts
//
// Asserts: scopes are asked by purpose and granted ones read per purpose
// (an account connected before analytics, or one that unticked it, keeps
// publishing and shows only the basic numbers); YouTube statistics parsed
// from strings, hidden likes absent (not zero), 50 ids per call, 1 unit per
// call; the Analytics report read by column name, a video with no row = 0,
// a 403 for permission keeps the basic numbers, a quota 403 stops; videos
// YouTube no longer returns are "gone"; TikTok video query 20 ids per call,
// no call without video.list; metric availability per platform; every
// platform has a reader (Instagram, Facebook, LinkedIn and X are pinned in
// metrics-readers.check.ts).

import assert from 'node:assert/strict';
import { check, done, stubHttp, type Reply } from '../../__checks__/stub';
import { authUrl, grants, PURPOSE_SCOPES, SCOPES, scopesFor } from '../../oauth';
import { connectPurposes } from '../../accounts';
import { youtubeFetcher, YT_ANALYTICS } from '../youtubeMetrics';
import { tiktokFetcher } from '../tiktokMetrics';
import { FETCHERS } from '../fetchers';
import { availability } from '../types';
import type { FetchContext, FetchTarget } from '../types';
import { SocialError } from '../../types';

const NOW = Date.UTC(2026, 11, 1, 12);
const PUB = new Date(Date.UTC(2026, 10, 20));
const targets = (n: number, prefix = 'v'): FetchTarget[] => Array.from({ length: n }, (_, i) => ({ postId: `p${i}`, videoId: `${prefix}${i}`, publishedAt: PUB }));

function ctx(replies: Reply[], analytics: boolean) {
  const s = stubHttp(replies);
  const spent: number[] = [];
  const calls: string[] = [];
  const c: FetchContext = { http: s.http, token: 'tok', analytics, now: NOW, spend: async (u) => { spent.push(u); }, call: async (a) => { calls.push(a); } };
  return { s, c, spent, calls };
}

const stats = (ids: string[], extra: Record<string, unknown> = {}): Reply => ({
  status: 200, json: { items: ids.map((id, i) => ({ id, statistics: { viewCount: String(100 * (i + 1)), likeCount: String(i + 1), commentCount: '2', ...extra } })) },
});

async function scopes(): Promise<void> {
  await check('scopes by purpose, consent per purpose: a plain connect does not ask for results', () => {
    const YA = 'https://www.googleapis.com/auth/yt-analytics.readonly';
    assert.ok(!SCOPES.youtube.includes(YA), 'publishing alone does not ask for analytics');
    assert.ok(SCOPES.youtube.includes('https://www.googleapis.com/auth/youtube.upload'));
    assert.deepEqual(PURPOSE_SCOPES.tiktok.analytics, ['video.list']);
    assert.ok(!SCOPES.tiktok.includes('video.list'));
    const creds = { clientId: 'c', clientSecret: 's', audited: false };
    const plain = new URL(authUrl('youtube', { creds, redirectUri: 'https://x/cb', state: 's', challenge: 'ch' })).searchParams;
    assert.ok(!plain.get('scope')?.split(' ').includes(YA));
    // "Allow results" asks for analytics, which brings publishing along.
    assert.deepEqual(connectPurposes('youtube', ['analytics']), ['publish', 'analytics']);
    const allow = new URL(authUrl('youtube', { creds, redirectUri: 'https://x/cb', state: 's', challenge: 'ch', scopes: scopesFor('youtube', ['analytics']) })).searchParams;
    assert.ok(allow.get('scope')?.split(' ').includes(YA) && allow.get('scope')?.split(' ').some((s) => s.endsWith('youtube.upload')));
    assert.ok(!allow.get('scope')?.split(' ').some((s) => s.endsWith('youtube.force-ssl')), 'live and comments are not asked for with results');
  });
  await check('granted scopes read per purpose', () => {
    const old = ['https://www.googleapis.com/auth/youtube.upload', 'https://www.googleapis.com/auth/youtube.readonly'];
    assert.equal(grants('youtube', old, 'publish'), true);
    assert.equal(grants('youtube', old, 'analytics'), false);
    assert.equal(grants('youtube', [...old, 'https://www.googleapis.com/auth/yt-analytics.readonly'], 'analytics'), true);
    assert.equal(grants('tiktok', ['user.info.basic', 'video.upload', 'video.publish'], 'analytics'), false);
    assert.equal(grants('tiktok', ['user.info.basic', 'video.list'], 'analytics'), true);
  });
}

async function youtube(): Promise<void> {
  await check('youtube: statistics + analytics merged, 1 unit, analytics counted as a call', async () => {
    const { s, c, spent, calls } = ctx([
      stats(['v0', 'v1'], { likeCount: undefined }),
      { status: 200, json: { columnHeaders: [{ name: 'video' }, { name: 'views' }, { name: 'estimatedMinutesWatched' }, { name: 'averageViewDuration' }, { name: 'shares' }, { name: 'subscribersGained' }], rows: [['v0', 90, 150, 100, 4, 3]] } },
    ], true);
    const r = await youtubeFetcher.fetch!(c, targets(2));
    assert.deepEqual(r.values.get('v0'), { watchMinutes: 150, avgViewSec: 100, shares: 4, subscribersGained: 3, views: 100, comments: 2 });
    assert.deepEqual(r.values.get('v1'), { watchMinutes: 0, avgViewSec: 0, shares: 0, subscribersGained: 0, views: 200, comments: 2 }, 'no analytics row = 0; hidden likes absent');
    assert.equal(r.values.get('v0')?.likes, undefined);
    assert.deepEqual(spent, [1]);
    assert.deepEqual(calls, ['youtube-analytics']);
    assert.ok(s.sent[0].url.startsWith('https://www.googleapis.com/youtube/v3/videos?part=statistics&id=v0,v1'));
    const a = new URL(s.sent[1].url);
    assert.equal(`${a.origin}${a.pathname}`, YT_ANALYTICS);
    assert.equal(a.searchParams.get('ids'), 'channel==MINE');
    assert.equal(a.searchParams.get('filters'), 'video==v0,v1');
    assert.equal(a.searchParams.get('dimensions'), 'video');
    assert.equal(a.searchParams.get('startDate'), '2026-11-19');
    assert.equal(a.searchParams.get('endDate'), '2026-12-01');
    assert.equal(s.sent[0].headers.authorization, 'Bearer tok');
  });

  await check('youtube: 120 videos = 3 calls of 50/50/20, 3 units, none without analytics scope', async () => {
    const all = targets(120);
    const ids = all.map((t) => t.videoId);
    const { s, c, spent, calls } = ctx([stats(ids.slice(0, 50)), stats(ids.slice(50, 100)), stats(ids.slice(100))], false);
    const r = await youtubeFetcher.fetch!(c, all);
    assert.equal(r.values.size, 120);
    assert.equal(s.sent.length, 3);
    assert.deepEqual(spent, [1, 1, 1]);
    assert.deepEqual(calls, []);
    assert.equal(youtubeFetcher.units!(120), 3);
    assert.equal(r.values.get('v0')?.watchMinutes, undefined, 'no analytics: the metric is absent, not zero');
  });

  await check('youtube: analytics refused for permission keeps the basic numbers', async () => {
    const { c } = ctx([stats(['v0']), { status: 403, json: { error: { errors: [{ reason: 'forbidden' }], message: 'Forbidden' } } }], true);
    const r = await youtubeFetcher.fetch!(c, targets(1));
    assert.deepEqual(r.values.get('v0'), { views: 100, likes: 1, comments: 2 });
  });

  await check('youtube: quota stops the read', async () => {
    const { c } = ctx([{ status: 403, json: { error: { errors: [{ reason: 'quotaExceeded' }] } } }], false);
    await assert.rejects(youtubeFetcher.fetch!(c, targets(1)), (e: unknown) => e instanceof SocialError && e.kind === 'quota');
  });

  await check('youtube: a video no longer returned is gone', async () => {
    const { c } = ctx([stats(['v0'])], false);
    const r = await youtubeFetcher.fetch!(c, targets(2));
    assert.deepEqual(r.gone, ['v1']);
  });
}

async function tiktok(): Promise<void> {
  await check('tiktok: video query, 20 per call, counts read', async () => {
    const all = targets(25, 't');
    const reply = (ids: string[]): Reply => ({ status: 200, json: { data: { videos: ids.map((id) => ({ id, view_count: 1000, like_count: 50, comment_count: 5, share_count: 7 })) }, error: { code: 'ok' } } });
    const ids = all.map((t) => t.videoId);
    const { s, c } = ctx([reply(ids.slice(0, 20)), reply(ids.slice(20).filter((x) => x !== 't24'))], true);
    const r = await tiktokFetcher.fetch!(c, all);
    assert.equal(s.sent.length, 2);
    assert.equal(s.sent[0].method, 'POST');
    assert.ok(s.sent[0].url.startsWith('https://open.tiktokapis.com/v2/video/query/?fields=id,view_count,like_count,comment_count,share_count'));
    assert.equal((JSON.parse(s.sent[0].body) as { filters: { video_ids: string[] } }).filters.video_ids.length, 20);
    assert.deepEqual(r.values.get('t0'), { views: 1000, likes: 50, comments: 5, shares: 7 });
    assert.deepEqual(r.gone, ['t24']);
  });

  await check('tiktok: no video.list, no call', async () => {
    const { s, c } = ctx([], false);
    const r = await tiktokFetcher.fetch!(c, targets(3, 't'));
    assert.equal(s.sent.length, 0);
    assert.equal(r.values.size, 0);
  });

  await check('tiktok: scope refused = reconnect', async () => {
    const { c } = ctx([{ status: 401, json: { error: { code: 'scope_not_authorized', message: 'no' } } }], true);
    await assert.rejects(tiktokFetcher.fetch!(c, targets(1, 't')), (e: unknown) => e instanceof SocialError && (e.kind === 'reconnect' || e.kind === 'auth'));
  });
}

async function availabilityChecks(): Promise<void> {
  await check('availability per platform', () => {
    assert.deepEqual(availability('youtube', true), {
      views: 'available', impressions: 'not-given', reach: 'not-given', watchMinutes: 'available', avgViewSec: 'available', likes: 'available',
      comments: 'available', shares: 'available', saves: 'not-given', clicks: 'not-given', subscribersGained: 'available',
    });
    const basic = availability('youtube', false);
    assert.equal(basic.views, 'available');
    assert.equal(basic.watchMinutes, 'needs-reconnect');
    const tt = availability('tiktok', true);
    assert.equal(tt.shares, 'available');
    assert.equal(tt.watchMinutes, 'not-given');
    assert.equal(tt.subscribersGained, 'not-given');
    assert.equal(availability('tiktok', false).views, 'needs-reconnect');
  });
  await check('every platform has a ready reader', () => {
    for (const p of ['youtube', 'tiktok', 'instagram', 'facebook', 'linkedin', 'x'] as const) {
      assert.equal(FETCHERS[p].ready, true);
      assert.equal(typeof FETCHERS[p].fetch, 'function');
    }
  });
}

async function main(): Promise<void> {
  await scopes();
  await youtube();
  await tiktok();
  await availabilityChecks();
  done();
}

main().catch((e: unknown) => { process.stderr.write(`${(e as Error).stack ?? String(e)}\n`); process.exit(1); });
