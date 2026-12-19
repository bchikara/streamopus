// Standalone check for the Instagram, Facebook, LinkedIn and X results readers, with stubbed fetch (no network).
//
//   run (from backend/):  npx tsx src/services/social/metrics/__checks__/metrics-readers.check.ts
//
// Asserts: the 'analytics' purpose asks for each platform's scopes only when
// chosen (Instagram instagram_manage_insights, Facebook read_insights,
// LinkedIn r_member_postAnalytics (+ r_organization_social with Company
// Pages) only once LinkedIn approved it, X nothing new); grants per purpose.
// Instagram: 50 media per call with likes/comments + Reel insights, ms turned
// into seconds and minutes, a deleted media found by reading each id on its
// own, a permission refusal keeps likes and comments, high Meta usage defers
// the rest. Facebook: Reel and feed video metric names, shares from stories
// by action. LinkedIn: five member calls per post, Company Page statistics in
// one call, 404 gone, 429 waits until midnight UTC, nothing without the
// permission. X: public metrics, video views from media, clicks only under
// 30 days and kept after, non-public refused -> public only, 100 per call,
// rate limit used up defers the rest, free plan says a paid plan is needed.
// A metric a platform does not give is absent, never 0.

import assert from 'node:assert/strict';
import { check, done, stubHttp, type Reply } from '../../__checks__/stub';
import { authUrl, grants, PURPOSE_SCOPES, SCOPES, scopesFor } from '../../oauth';
import { metaScopes } from '../../metaOAuth';
import { lxScopes } from '../../oauthLx';
import { instagramFetcher, IG_INSIGHTS } from '../instagramMetrics';
import { facebookFetcher } from '../facebookMetrics';
import { linkedinFetcher } from '../linkedinMetrics';
import { xFetcher, X_PLAN_MESSAGE } from '../xMetrics';
import { availability, type FetchContext, type FetchTarget } from '../types';
import { SocialError } from '../../types';

const NOW = Date.UTC(2026, 11, 1, 12);
const DAY = 86_400_000;
const PUB = new Date(NOW - 3 * DAY);
const targets = (ids: string[], extra: Partial<FetchTarget> = {}): FetchTarget[] => ids.map((videoId, i) => ({ postId: `p${i}`, videoId, publishedAt: PUB, ...extra }));

function ctx(replies: Reply[], analytics: boolean) {
  const s = stubHttp(replies);
  const c: FetchContext = { http: s.http, token: 'tok', analytics, now: NOW, apiVersion: '202510', spend: async () => undefined };
  return { s, c };
}

const igNode = (likes: number) => ({
  like_count: likes, comments_count: 3,
  insights: { data: [
    { name: 'views', period: 'lifetime', values: [{ value: 900 }] }, { name: 'reach', values: [{ value: 700 }] },
    { name: 'shares', values: [{ value: 12 }] }, { name: 'saved', values: [{ value: 8 }] },
    { name: 'ig_reels_avg_watch_time', values: [{ value: 4500 }] }, { name: 'ig_reels_video_view_total_time', values: [{ value: 600_000 }] },
  ] },
});

async function scopes(): Promise<void> {
  await check('analytics scopes per platform, asked only for results', () => {
    assert.deepEqual(PURPOSE_SCOPES.instagram.analytics, ['instagram_manage_insights']);
    assert.deepEqual(PURPOSE_SCOPES.facebook.analytics, ['read_insights']);
    assert.ok(!SCOPES.instagram.includes('instagram_manage_insights') && !SCOPES.facebook.includes('read_insights'), 'a plain connect does not ask');
    assert.ok(metaScopes('instagram', ['publish', 'analytics']).includes('instagram_manage_insights'));
    assert.ok(!metaScopes('instagram', ['publish', 'engage']).includes('instagram_manage_insights'));
    const ig = new URL(authUrl('instagram', { creds: { clientId: 'm', clientSecret: 's', audited: false }, redirectUri: 'r', state: 's', scopes: scopesFor('instagram', ['analytics']) }));
    assert.ok(ig.searchParams.get('scope')?.split(',').includes('instagram_manage_insights') && ig.searchParams.get('scope')?.split(',').includes('instagram_content_publish'));
  });
  await check('linkedin: analytics scopes only once LinkedIn approved them; Company Page one only with page posting', () => {
    const li = { clientId: 'l', clientSecret: 's', audited: true, orgPosting: false, apiVersion: '202510' };
    const url = (creds: typeof li & { postAnalytics?: boolean }, purposes: Array<'publish' | 'analytics'>) => new URL(authUrl('linkedin', { creds, redirectUri: 'r', state: 's', scopes: scopesFor('linkedin', purposes) })).searchParams.get('scope');
    assert.equal(url({ ...li, postAnalytics: false }, ['analytics']), 'openid profile w_member_social', 'not approved: never asked (LinkedIn would refuse the sign-in)');
    assert.equal(url({ ...li, postAnalytics: true }, ['publish']), 'openid profile w_member_social', 'plain connect: no analytics');
    assert.equal(url({ ...li, postAnalytics: true }, ['analytics']), 'openid profile w_member_social r_member_postAnalytics');
    assert.deepEqual(lxScopes('linkedin', { ...li, orgPosting: true, postAnalytics: true } as typeof li, true).slice(-2), ['r_member_postAnalytics', 'r_organization_social']);
    assert.equal(url({ ...li, postAnalytics: true }, ['analytics']), url({ ...li, postAnalytics: true }, ['publish', 'analytics']));
  });
  await check('grants per purpose: Meta as asked, LinkedIn either scope, X with tweet.read', () => {
    assert.equal(grants('instagram', SCOPES.instagram, 'analytics'), false);
    assert.equal(grants('instagram', [...SCOPES.instagram, 'instagram_manage_insights'], 'analytics'), true);
    assert.equal(grants('facebook', [...SCOPES.facebook, 'read_insights'], 'analytics'), true);
    assert.equal(grants('linkedin', ['openid', 'profile', 'w_member_social'], 'analytics'), false);
    assert.equal(grants('linkedin', ['openid', 'profile', 'w_member_social', 'r_organization_social'], 'analytics'), true);
    assert.equal(grants('linkedin', ['openid', 'profile', 'w_member_social', 'r_member_postAnalytics'], 'publish'), true);
    assert.equal(grants('x', SCOPES.x, 'analytics'), true, 'X reads with the publishing scopes');
    assert.equal(grants('x', ['tweet.write', 'media.write'], 'analytics'), false);
  });
  await check('availability: absent metrics are "not-given", never zero', () => {
    const li = availability('linkedin', true);
    assert.equal(li.views, 'not-given');
    assert.equal(li.impressions, 'available');
    assert.equal(availability('linkedin', false).impressions, 'needs-reconnect');
    const ig = availability('instagram', false);
    assert.equal(ig.likes, 'available');
    assert.equal(ig.reach, 'needs-reconnect');
    assert.equal(ig.subscribersGained, 'not-given');
    assert.equal(availability('x', false).impressions, 'available');
    assert.equal(availability('facebook', true).saves, 'not-given');
  });
}

async function instagram(): Promise<void> {
  await check('instagram: one call for many media, insights parsed, ms -> s / min', async () => {
    const { s, c } = ctx([{ status: 200, json: { m1: igNode(40), m2: { like_count: 5, comments_count: 0 } } }], true);
    const r = await instagramFetcher.fetch!(c, targets(['m1', 'm2']));
    assert.equal(s.sent.length, 1);
    const u = new URL(s.sent[0].url);
    assert.equal(u.pathname, '/v23.0/');
    assert.equal(u.searchParams.get('ids'), 'm1,m2');
    assert.equal(u.searchParams.get('fields'), `like_count,comments_count,insights.metric(${IG_INSIGHTS})`);
    assert.equal(s.sent[0].headers.authorization, 'Bearer tok');
    assert.deepEqual(r.values.get('m1'), { likes: 40, comments: 3, views: 900, reach: 700, shares: 12, saves: 8, avgViewSec: 4.5, watchMinutes: 10 });
    assert.deepEqual(r.values.get('m2'), { likes: 5, comments: 0 }, 'no insights returned: absent, not zero');
  });
  await check('instagram: without results permission only likes and comments are asked', async () => {
    const { s, c } = ctx([{ status: 200, json: { m1: { like_count: 7, comments_count: 1 } } }], false);
    const r = await instagramFetcher.fetch!(c, targets(['m1']));
    assert.equal(new URL(s.sent[0].url).searchParams.get('fields'), 'like_count,comments_count');
    assert.deepEqual(r.values.get('m1'), { likes: 7, comments: 1 });
  });
  await check('instagram: a deleted media fails the batch; each id read alone, the missing one gone', async () => {
    const missing: Reply = { status: 400, json: { error: { code: 100, error_subcode: 33, message: 'Unsupported get request.' } } };
    const { s, c } = ctx([missing, { status: 200, json: igNode(10) }, missing], true);
    const r = await instagramFetcher.fetch!(c, targets(['m1', 'gone1']));
    assert.equal(s.sent.length, 3);
    assert.ok(s.sent[1].url.includes('/v23.0/m1?fields='));
    assert.deepEqual(r.gone, ['gone1']);
    assert.equal(r.values.get('m1')?.views, 900);
  });
  await check('instagram: insights refused for permission keep likes and comments', async () => {
    const { s, c } = ctx([{ status: 403, json: { error: { code: 10, message: 'Application does not have permission' } } }, { status: 200, json: { m1: { like_count: 2, comments_count: 1 } } }], true);
    const r = await instagramFetcher.fetch!(c, targets(['m1']));
    assert.equal(new URL(s.sent[1].url).searchParams.get('fields'), 'like_count,comments_count');
    assert.deepEqual(r.values.get('m1'), { likes: 2, comments: 1 });
  });
  await check('instagram: 60 media = 2 calls; Meta usage at 85% defers the rest', async () => {
    const ids = Array.from({ length: 120 }, (_, i) => `m${i}`);
    const body = (list: string[]) => Object.fromEntries(list.map((id) => [id, { like_count: 1, comments_count: 1 }]));
    const usage = JSON.stringify({ '1789': [{ call_count: 85, total_time: 10, total_cputime: 5, estimated_time_to_regain_access: 0 }] });
    const { s, c } = ctx([{ status: 200, json: body(ids.slice(0, 50)), headers: { 'x-business-use-case-usage': usage } }], false);
    const r = await instagramFetcher.fetch!(c, targets(ids));
    assert.equal(s.sent.length, 1);
    assert.equal(r.values.size, 50);
    assert.equal(r.later?.ids.length, 70);
    assert.equal(r.later?.at.getTime(), NOW + 60 * 60_000);
  });
  await check('instagram: a Meta throttle is a quota wait, not a failure', async () => {
    const { c } = ctx([{ status: 400, json: { error: { code: 80002, message: 'too many calls' } }, headers: { 'x-business-use-case-usage': JSON.stringify({ a: [{ call_count: 100, estimated_time_to_regain_access: 40 }] }) } }], true);
    await assert.rejects(instagramFetcher.fetch!(c, targets(['m1'])), (e: unknown) => e instanceof SocialError && e.kind === 'quota' && (e as SocialError & { retryAt: Date }).retryAt.getTime() > Date.now() + 39 * 60_000);
  });
}

async function facebook(): Promise<void> {
  await check('facebook: reel and feed video insights, likes and comments summaries', async () => {
    const reel = {
      likes: { data: [], summary: { total_count: 30 } }, comments: { data: [], summary: { total_count: 4 } },
      video_insights: { data: [
        { name: 'fb_reels_total_plays', values: [{ value: 2000 }] }, { name: 'post_impressions_unique', values: [{ value: 1500 }] },
        { name: 'post_video_avg_time_watched', values: [{ value: 6000 }] }, { name: 'post_video_view_time', values: [{ value: 1_200_000 }] },
      ] },
    };
    const feed = {
      likes: { summary: { total_count: 3 } }, comments: { summary: { total_count: 0 } },
      video_insights: { data: [
        { name: 'total_video_views', values: [{ value: 400 }] }, { name: 'total_video_impressions_unique', values: [{ value: 350 }] },
        { name: 'total_video_stories_by_action_type', values: [{ value: { share: 5, like: 3, comment: 0 } }] },
      ] },
    };
    const { s, c } = ctx([{ status: 200, json: { r1: reel, v1: feed } }], true);
    const r = await facebookFetcher.fetch!(c, targets(['r1', 'v1']));
    assert.ok(new URL(s.sent[0].url).searchParams.get('fields')?.includes('video_insights{name,period,values}'));
    assert.deepEqual(r.values.get('r1'), { likes: 30, comments: 4, views: 2000, reach: 1500, avgViewSec: 6, watchMinutes: 20 });
    assert.deepEqual(r.values.get('v1'), { likes: 3, comments: 0, views: 400, reach: 350, shares: 5 });
  });
  await check('facebook: without read_insights only the summaries', async () => {
    const { s, c } = ctx([{ status: 200, json: { v1: { likes: { summary: { total_count: 1 } }, comments: { summary: { total_count: 2 } } } } }], false);
    const r = await facebookFetcher.fetch!(c, targets(['v1']));
    assert.ok(!new URL(s.sent[0].url).searchParams.get('fields')?.includes('video_insights'));
    assert.deepEqual(r.values.get('v1'), { likes: 1, comments: 2 });
  });
}

const liCount = (n: number): Reply => ({ status: 200, json: { elements: [{ count: n, metricType: { 'com.linkedin.adsexternalapi.memberanalytics.v1.CreatorPostAnalyticsMetricTypeV1': 'X' } }] } });

async function linkedin(): Promise<void> {
  await check('linkedin: member post = five TOTAL calls; Company Page posts in one statistics call', async () => {
    const org = 'urn:li:organization:42';
    const { s, c } = ctx([
      liCount(1000), liCount(800), liCount(40), liCount(6), liCount(3),
      { status: 200, json: { elements: [{ ugcPost: 'urn:li:ugcPost:7', totalShareStatistics: { impressionCount: 500, uniqueImpressionsCount: 420, likeCount: 9, commentCount: 1, shareCount: 2, clickCount: 11, engagement: 0.04 } }] } },
    ], true);
    const r = await linkedinFetcher.fetch!(c, [...targets(['urn:li:share:1']), ...targets(['urn:li:ugcPost:7', 'urn:li:share:8'], { author: org })]);
    assert.equal(s.sent.length, 6);
    const m = new URL(s.sent[0].url);
    assert.equal(m.pathname, '/rest/memberCreatorPostAnalytics');
    assert.ok(s.sent[0].url.includes('entity=(share:urn%3Ali%3Ashare%3A1)') && s.sent[0].url.includes('queryType=IMPRESSION') && s.sent[0].url.includes('aggregation=TOTAL'));
    assert.equal(s.sent[0].headers['linkedin-version'], '202510');
    assert.ok(s.sent[1].url.includes('queryType=MEMBERS_REACHED'));
    assert.deepEqual(r.values.get('urn:li:share:1'), { impressions: 1000, reach: 800, likes: 40, comments: 6, shares: 3 }, 'no views: LinkedIn does not give them');
    assert.ok(s.sent[5].url.includes('/rest/organizationalEntityShareStatistics?q=organizationalEntity&organizationalEntity=urn%3Ali%3Aorganization%3A42'));
    assert.ok(s.sent[5].url.includes('shares=List(urn%3Ali%3Ashare%3A8)') && s.sent[5].url.includes('ugcPosts=List(urn%3Ali%3AugcPost%3A7)'));
    assert.deepEqual(r.values.get('urn:li:ugcPost:7'), { impressions: 500, reach: 420, likes: 9, comments: 1, shares: 2, clicks: 11 });
    assert.deepEqual(r.later?.ids, ['urn:li:share:8'], 'a page post without statistics yet is asked again later, not called gone');
  });
  await check('linkedin: 404 = gone; nothing read without the permission', async () => {
    const a = ctx([{ status: 404, json: { message: 'Not found' } }], true);
    const r = await linkedinFetcher.fetch!(a.c, targets(['urn:li:share:9']));
    assert.deepEqual(r.gone, ['urn:li:share:9']);
    const b = ctx([], false);
    const none = await linkedinFetcher.fetch!(b.c, targets(['urn:li:share:9']));
    assert.equal(b.s.sent.length, 0);
    assert.equal(none.values.size, 0);
  });
  await check('linkedin: 429 waits until midnight UTC; 403 asks to allow results', async () => {
    const a = ctx([{ status: 429, json: { message: 'Too many' } }], true);
    await assert.rejects(linkedinFetcher.fetch!(a.c, targets(['urn:li:share:1'])), (e: unknown) => e instanceof SocialError && e.kind === 'quota' && (e as SocialError & { retryAt: Date }).retryAt.toISOString() === '2026-12-02T00:00:00.000Z');
    const b = ctx([{ status: 403, json: { message: 'Not enough permissions' } }], true);
    await assert.rejects(linkedinFetcher.fetch!(b.c, targets(['urn:li:share:1'])), (e: unknown) => e instanceof SocialError && e.kind === 'reconnect' && /Allow results/.test(e.message));
  });
  await check('linkedin: blocked until LinkedIn approved post analytics', () => {
    const cfg = { linkedin: { clientId: 'l', clientSecret: 's', audited: true, orgPosting: false, apiVersion: '202510' } } as Parameters<NonNullable<typeof linkedinFetcher.blocked>>[0];
    assert.match(linkedinFetcher.blocked!(cfg) ?? '', /coming soon to Cue/);
    assert.equal(linkedinFetcher.blocked!({ ...cfg, linkedin: { ...cfg.linkedin, postAnalytics: true } }), undefined);
  });
}

const tweet = (id: string, extra: Record<string, unknown> = {}) => ({
  id, attachments: { media_keys: [`k${id}`] },
  public_metrics: { retweet_count: 4, reply_count: 2, like_count: 30, quote_count: 1, bookmark_count: 5, impression_count: 2500 }, ...extra,
});

async function x(): Promise<void> {
  await check('x: public metrics + video views; clicks only for recent posts', async () => {
    const { s, c } = ctx([
      { status: 200, json: { data: [tweet('1', { non_public_metrics: { impression_count: 2500, url_link_clicks: 7, user_profile_clicks: 3 } })], includes: { media: [{ media_key: 'k1', type: 'video', public_metrics: { view_count: 900 } }] } }, headers: { 'x-rate-limit-remaining': '10', 'x-rate-limit-reset': String(NOW / 1000 + 900) } },
      { status: 200, json: { data: [tweet('2')], includes: { media: [{ media_key: 'k2', type: 'video' }] } } },
    ], true);
    const old = { postId: 'old', videoId: '2', publishedAt: new Date(NOW - 40 * DAY), latest: { clicks: 12 } };
    const r = await xFetcher.fetch!(c, [...targets(['1']), old]);
    const u = new URL(s.sent[0].url);
    assert.equal(u.pathname, '/2/tweets');
    assert.equal(u.searchParams.get('tweet.fields'), 'public_metrics,non_public_metrics');
    assert.equal(new URL(s.sent[1].url).searchParams.get('tweet.fields'), 'public_metrics', 'over 30 days: public only');
    assert.deepEqual(r.values.get('1'), { impressions: 2500, likes: 30, comments: 2, shares: 4, saves: 5, views: 900, clicks: 10 });
    assert.deepEqual(r.values.get('2'), { impressions: 2500, likes: 30, comments: 2, shares: 4, saves: 5, clicks: 12 }, 'no view count: absent; old clicks kept');
  });
  await check('x: non-public refused -> read again with public metrics; missing post gone', async () => {
    const { s, c } = ctx([
      { status: 403, json: { title: 'Forbidden', detail: 'Sorry, you are not authorized to see the field non_public_metrics.' } },
      { status: 200, json: { data: [tweet('1')], errors: [{ resource_id: '3', title: 'Not Found Error' }] } },
    ], true);
    const r = await xFetcher.fetch!(c, targets(['1', '3']));
    assert.equal(s.sent.length, 2);
    assert.equal(new URL(s.sent[1].url).searchParams.get('tweet.fields'), 'public_metrics');
    assert.equal(r.values.get('1')?.clicks, undefined);
    assert.deepEqual(r.gone, ['3']);
  });
  await check('x: 100 per call; rate limit used up defers the rest to the reset', async () => {
    const ids = Array.from({ length: 150 }, (_, i) => String(i + 1));
    const resetSec = NOW / 1000 + 600;
    const { s, c } = ctx([{ status: 200, json: { data: ids.slice(0, 100).map((id) => tweet(id)) }, headers: { 'x-rate-limit-remaining': '0', 'x-rate-limit-reset': String(resetSec) } }], true);
    const r = await xFetcher.fetch!(c, targets(ids));
    assert.equal(s.sent.length, 1);
    assert.equal(new URL(s.sent[0].url).searchParams.get('ids')?.split(',').length, 100);
    assert.equal(r.values.size, 100);
    assert.equal(r.later?.ids.length, 50);
    assert.equal(r.later?.at.getTime(), resetSec * 1000);
  });
  await check('x: free plan says a paid plan is needed (kept apart from failures); 429 is a quota wait', async () => {
    const a = ctx([{ status: 403, json: { title: 'Client Forbidden', reason: 'client-not-enrolled', detail: 'attach to a project' } }], true);
    await assert.rejects(xFetcher.fetch!(a.c, targets(['1'])), (e: unknown) => e instanceof SocialError && e.reason === 'plan' && e.message === X_PLAN_MESSAGE);
    const b = ctx([{ status: 402, json: { title: 'CreditsDepleted' } }], true);
    await assert.rejects(xFetcher.fetch!(b.c, targets(['1'], { publishedAt: new Date(NOW - 40 * DAY) })), (e: unknown) => e instanceof SocialError && e.reason === 'plan');
    const d = ctx([{ status: 429, json: { title: 'Too Many Requests' }, headers: { 'x-rate-limit-reset': String(NOW / 1000 + 300) } }], true);
    await assert.rejects(xFetcher.fetch!(d.c, targets(['1'], { publishedAt: new Date(NOW - 40 * DAY) })), (e: unknown) => e instanceof SocialError && e.kind === 'quota');
  });
}

async function main(): Promise<void> {
  await scopes();
  await instagram();
  await facebook();
  await linkedin();
  await x();
  done();
}

main().catch((e: unknown) => { process.stderr.write(`${(e as Error).stack ?? String(e)}\n`); process.exit(1); });
