// Standalone check for Instagram and Facebook Page publishing, with stubbed fetch (no network).
//
//   run (from backend/):  npx tsx src/services/social/__checks__/meta-publish.check.ts
//
// Asserts: the Facebook Login address (state, scopes or the Login for
// Business config id); the code swapped for a short then a long-lived user
// token; Pages and linked Instagram accounts read from /me/accounts (Pages
// without CREATE_CONTENT and Pages without Instagram left out); a dead Page
// token re-read from the user token once (tokens.ts withToken + refreshMeta)
// and the account marked "reconnect" when that fails; revoke sent with the
// app token; Graph errors sorted (auth, reconnect, rate limit with the wait
// from the usage headers, transient, fatal); the Instagram container,
// status, publishing limit, publish and permalink calls; Facebook feed video
// and the three reel calls; caption, hashtag, length and shape rules; the
// rolling posting limits; the "not set up" state without META_APP_ID.

import assert from 'node:assert/strict';
import { metaAuthUrl, metaDestinations, metaExchangeCode, refreshMeta, revokeMeta, META_TOKEN_URL } from '../metaOAuth';
import { GRAPH, GRAPH_VIDEO, metaFailure, usageFromHeaders } from '../metaGraph';
import { fbReel, fbVideoFromUrl, fbVideoStatus, igContainerStatus, igCreateContainer, igPermalink, igPublish, igPublishingLimit } from '../metaPublish';
import { checkFacebook, checkInstagram, countHashtags, countMentions, defaultFbFormat } from '../metaRules';
import { fbReelPlan, igLimitPlan } from '../metaQuota';
import { sealTokens, withToken, type TokenDeps, type TokenHolder } from '../tokens';
import { authUrl, SCOPES } from '../oauth';
import { platformStatus, type SocialConfig } from '../config';
import { SocialError } from '../types';
import { check, done, stubHttp } from './stub';

const creds = { clientId: 'app1', clientSecret: 'appsecret', audited: false };
const NOW = Date.UTC(2026, 10, 27, 12);
const cfg = (id = 'app1'): SocialConfig => ({
  youtube: { clientId: '', clientSecret: '', audited: false, dailyQuota: 10000, uploadUnits: 1600, metricsReserve: 3400 },
  tiktok: { clientId: '', clientSecret: '', audited: false },
  instagram: { ...creds, clientId: id, clientSecret: id ? 'appsecret' : '' }, facebook: { ...creds, clientId: id, clientSecret: id ? 'appsecret' : '' },
  linkedin: { clientId: '', clientSecret: '', audited: true, orgPosting: false, apiVersion: '202510' }, x: { clientId: '', clientSecret: '', audited: true }, twitch: { clientId: '', clientSecret: '', audited: true },
  metaConfigId: '', publicApiUrl: '', frontendUrl: 'https://app.test',
});
const graphErr = (code: number, subcode = 0, extra: Record<string, unknown> = {}) => ({ error: { message: 'x', type: 'OAuthException', code, error_subcode: subcode, ...extra } });
const MB = 1024 * 1024;

async function oauthChecks(): Promise<void> {
  await check('login address: scopes, or the config id', () => {
    const q = new URL(metaAuthUrl('instagram', { creds, redirectUri: 'https://api.test/api/social/oauth/instagram/callback', state: 's1' })).searchParams;
    assert.equal(q.get('client_id'), 'app1');
    assert.equal(q.get('state'), 's1');
    assert.equal(q.get('response_type'), 'code');
    assert.ok(q.get('scope')?.split(',').includes('instagram_content_publish'));
    const viaAuth = new URL(authUrl('facebook', { creds, redirectUri: 'https://api.test/cb', state: 's2', configId: 'cfg9' }));
    assert.ok(viaAuth.href.startsWith('https://www.facebook.com/'));
    assert.equal(viaAuth.searchParams.get('config_id'), 'cfg9');
    assert.equal(viaAuth.searchParams.get('scope'), null);
    assert.ok(SCOPES.facebook.includes('pages_manage_posts'));
  });

  await check('code -> short-lived -> long-lived user token', async () => {
    const s = stubHttp([{ status: 200, json: { access_token: 'short', expires_in: 3600 } }, { status: 200, json: { access_token: 'long', expires_in: 5_184_000 } }]);
    const r = await metaExchangeCode(s.http, { creds, code: 'c0de', redirectUri: 'https://api.test/cb', now: NOW });
    assert.equal(r.token, 'long');
    assert.equal(r.expiresAt.getTime(), NOW + 5_184_000_000);
    assert.equal(s.sent[0].url, META_TOKEN_URL);
    assert.match(s.sent[0].body, /code=c0de/);
    assert.match(s.sent[1].body, /grant_type=fb_exchange_token/);
    assert.match(s.sent[1].body, /fb_exchange_token=short/);
  });

  const pages = { data: [
    { id: 'pg1', name: 'Cue Show', access_token: 'ptok1', tasks: ['CREATE_CONTENT', 'MANAGE'], instagram_business_account: { id: 'ig1', username: 'cueshow', profile_picture_url: 'https://p/ig.jpg' } },
    { id: 'pg2', name: 'Analytics only', access_token: 'ptok2', tasks: ['ANALYZE'] },
  ] };
  await check('destinations: Pages with posting rights, linked Instagram accounts', async () => {
    const fb = await metaDestinations(stubHttp([{ status: 200, json: { id: 'u77' } }, { status: 200, json: pages }]).http, 'long', 'facebook');
    assert.equal(fb.metaUserId, 'u77');
    assert.deepEqual(fb.list.map((d) => d.externalId), ['pg1']);
    const s = stubHttp([{ status: 200, json: { id: 'u77' } }, { status: 200, json: pages }]);
    const igs = await metaDestinations(s.http, 'long', 'instagram');
    assert.deepEqual(igs.list.map((d) => [d.externalId, d.handle, d.pageId, d.pageToken]), [['ig1', '@cueshow', 'pg1', 'ptok1']]);
    assert.equal(s.sent[1].headers.authorization, 'Bearer long');
    assert.ok(!s.sent[1].url.includes('access_token=long'), 'the token stays out of the address');
  });

  await check('revoke with the app token', async () => {
    const s = stubHttp([{ status: 200, json: { success: true } }]);
    assert.equal(await revokeMeta(s.http, creds, 'u77'), true);
    assert.equal(s.sent[0].method, 'DELETE');
    assert.equal(s.sent[0].url, `${GRAPH}/u77/permissions`);
    assert.equal(s.sent[0].headers.authorization, 'Bearer app1|appsecret');
    assert.equal(await revokeMeta(stubHttp([new Error('down')]).http, creds, 'u77'), false);
  });
}

function holder(): TokenHolder {
  return { platform: 'instagram', metaPageId: 'pg1', ...sealTokens({ accessToken: 'old-page', refreshToken: 'user-long', expiresAt: new Date(NOW + 10 * 365 * 86_400_000), scopes: ['instagram_basic'] }) };
}

async function tokenChecks(): Promise<void> {
  await check('a dead Page token is re-read from the user token once', async () => {
    const log: string[] = [];
    const s = stubHttp([{ status: 200, json: { access_token: 'user-longer', expires_in: 5_184_000 } }, { status: 200, json: { access_token: 'new-page', id: 'pg1' } }]);
    const deps: TokenDeps = { http: s.http, cfg: cfg(), now: () => NOW, save: async (t) => { log.push(`save:${t.scopes.join(',')}`); }, lost: async () => { log.push('lost'); } };
    const used: string[] = [];
    const r = await withToken(holder(), deps, async (t) => {
      used.push(t);
      if (t === 'old-page') throw metaFailure(400, graphErr(190, 463));
      return 'posted';
    });
    assert.equal(r, 'posted');
    assert.deepEqual(used, ['old-page', 'new-page']);
    assert.equal(s.sent[1].url, `${GRAPH}/pg1?fields=access_token`);
    assert.deepEqual(log, ['save:instagram_basic'], 'scopes kept on refresh');
  });

  await check('a refused re-read marks the account reconnect', async () => {
    const log: string[] = [];
    const s = stubHttp([{ status: 400, json: graphErr(190, 460) }]);
    const deps: TokenDeps = { http: s.http, cfg: cfg(), now: () => NOW, save: async () => { log.push('save'); }, lost: async () => { log.push('lost'); } };
    await assert.rejects(withToken(holder(), deps, async () => { throw metaFailure(400, graphErr(190)); }), (e: unknown) => e instanceof SocialError && e.kind === 'reconnect');
    assert.deepEqual(log, ['lost']);
    await assert.rejects(refreshMeta(stubHttp([{ status: 200, json: { access_token: 'u' } }, { status: 200, json: {} }]).http, creds, 'u', 'pg1'), (e: unknown) => e instanceof SocialError && e.kind === 'reconnect');
  });
}

async function errorChecks(): Promise<void> {
  await check('Graph errors sorted', () => {
    assert.equal(metaFailure(400, graphErr(190, 463)).kind, 'auth');
    assert.equal(metaFailure(400, graphErr(190, 460)).kind, 'reconnect');
    assert.equal(metaFailure(403, graphErr(200)).kind, 'reconnect');
    assert.equal(metaFailure(500, graphErr(2)).kind, 'transient');
    assert.equal(metaFailure(400, graphErr(100, 2207052)).kind, 'transient');
    assert.equal(metaFailure(400, graphErr(368)).kind, 'fatal');
    const fmt = metaFailure(400, graphErr(100, 2207026));
    assert.equal(fmt.kind, 'fatal');
    assert.match(fmt.message, /MP4/);
    const headers = new Headers({ 'x-business-use-case-usage': JSON.stringify({ pg1: [{ type: 'pages', call_count: 100, total_time: 40, total_cputime: 10, estimated_time_to_regain_access: 42 }] }) });
    const rate = metaFailure(400, graphErr(80001), headers, NOW) as SocialError & { retryAt?: Date };
    assert.equal(rate.kind, 'quota');
    assert.equal(rate.retryAt?.getTime(), NOW + 42 * 60_000);
    const limit = metaFailure(400, graphErr(9, 2207042), null, NOW) as SocialError & { retryAt?: Date };
    assert.equal(limit.kind, 'quota');
    assert.equal(limit.retryAt?.getTime(), NOW + 60 * 60_000);
  });

  await check('usage headers', () => {
    const u = usageFromHeaders(new Headers({ 'x-app-usage': '{"call_count":91,"total_time":12,"total_cputime":3}' }));
    assert.deepEqual(u, { percent: 91, regainMin: 0 });
    assert.deepEqual(usageFromHeaders(new Headers({ 'x-app-usage': 'not json' })), { percent: 0, regainMin: 0 });
  });
}

async function instagramChecks(): Promise<void> {
  await check('Instagram: container, status, limit, publish, permalink', async () => {
    const s = stubHttp([{ status: 200, json: { id: 'ctr1' } }]);
    const id = await igCreateContainer(s.http, 'ptok', 'ig1', { videoUrl: 'https://r2.test/v.mp4?X-Amz-Signature=abc', caption: 'New #episode', shareToFeed: true, thumbOffsetMs: 1500 });
    assert.equal(id, 'ctr1');
    assert.equal(s.sent[0].url, `${GRAPH}/ig1/media`);
    const form = new URLSearchParams(s.sent[0].body);
    assert.deepEqual([form.get('media_type'), form.get('share_to_feed'), form.get('thumb_offset'), form.get('caption')], ['REELS', 'true', '1500', 'New #episode']);
    assert.equal(form.get('video_url'), 'https://r2.test/v.mp4?X-Amz-Signature=abc');
    const st = async (json: unknown) => igContainerStatus(stubHttp([{ status: 200, json }]).http, 'ptok', 'ctr1');
    assert.deepEqual(await st({ status_code: 'IN_PROGRESS' }), { state: 'processing' });
    assert.deepEqual(await st({ status_code: 'FINISHED' }), { state: 'ready' });
    assert.deepEqual(await st({ status_code: 'PUBLISHED' }), { state: 'published' });
    const exp = await st({ status_code: 'EXPIRED' });
    assert.match(exp.state === 'failed' ? exp.message : '', /24 hours/);
    const lim = await igPublishingLimit(stubHttp([{ status: 200, json: { data: [{ config: { quota_total: 50, quota_duration: 86400 }, quota_usage: 4 }] } }]).http, 'ptok', 'ig1');
    assert.deepEqual(lim, { used: 4, total: 50 });
    const p = stubHttp([{ status: 200, json: { id: 'media9' } }, { status: 200, json: { permalink: 'https://www.instagram.com/reel/abc/' } }]);
    assert.equal(await igPublish(p.http, 'ptok', 'ig1', 'ctr1'), 'media9');
    assert.equal(new URLSearchParams(p.sent[0].body).get('creation_id'), 'ctr1');
    assert.equal(await igPermalink(p.http, 'ptok', 'media9'), 'https://www.instagram.com/reel/abc/');
  });
}

async function facebookChecks(): Promise<void> {
  await check('Facebook: feed video from a link', async () => {
    const s = stubHttp([{ status: 200, json: { id: 'vid1' } }]);
    assert.equal(await fbVideoFromUrl(s.http, 'ptok', 'pg1', { fileUrl: 'https://r2.test/v.mp4', title: 'Episode 12', description: 'About' }), 'vid1');
    assert.equal(s.sent[0].url, `${GRAPH_VIDEO}/pg1/videos`);
    const f = new URLSearchParams(s.sent[0].body);
    assert.deepEqual([f.get('file_url'), f.get('title'), f.get('published')], ['https://r2.test/v.mp4', 'Episode 12', 'true']);
  });

  await check('Facebook: reel start, hosted upload, finish', async () => {
    const s = stubHttp([
      { status: 200, json: { video_id: 'r1', upload_url: 'https://rupload.facebook.com/video-upload/v23.0/r1' } },
      { status: 200, json: { success: true } },
      { status: 200, json: { success: true } },
    ]);
    assert.equal(await fbReel(s.http, 'ptok', 'pg1', { fileUrl: 'https://r2.test/v.mp4', description: 'Short one' }), 'r1');
    assert.deepEqual(JSON.parse(s.sent[0].body), { upload_phase: 'start' });
    assert.equal(s.sent[1].headers.file_url, 'https://r2.test/v.mp4');
    assert.equal(s.sent[1].headers.authorization, 'OAuth ptok');
    const fin = new URL(s.sent[2].url).searchParams;
    assert.deepEqual([fin.get('upload_phase'), fin.get('video_state'), fin.get('video_id')], ['finish', 'PUBLISHED', 'r1']);
  });

  await check('Facebook: status', async () => {
    const st = async (json: unknown) => fbVideoStatus(stubHttp([{ status: 200, json }]).http, 'ptok', 'vid1');
    assert.deepEqual(await st({ status: { video_status: 'processing' } }), { state: 'processing' });
    assert.deepEqual(await st({ status: { video_status: 'ready', publishing_phase: { status: 'complete' } }, permalink_url: '/reel/123' }), { state: 'published', url: 'https://www.facebook.com/reel/123' });
    assert.deepEqual(await st({ status: { video_status: 'ready', publishing_phase: { status: 'in_progress' } } }), { state: 'processing' });
    assert.equal((await st({ status: { video_status: 'error', processing_phase: { status: 'error', error: { message: 'bad codec' } } } })).state, 'failed');
  });
}

async function ruleChecks(): Promise<void> {
  const vert = { aspect: '9:16', durationSec: 45, size: 20 * MB };
  await check('Instagram rules', () => {
    assert.equal(countHashtags('#one #two a#not &#38; #three'), 3);
    assert.equal(countMentions('@sam and @lee.k, mail a@b.c'), 2);
    const ok = checkInstagram({ caption: ' New episode #talk ', placement: 'reels_only', coverAtSec: 99 }, vert);
    assert.ok(ok.ok);
    assert.deepEqual(ok.ok && ok.value, { caption: 'New episode #talk', placement: 'reels_only', coverAtSec: 45 });
    const tags = Array.from({ length: 31 }, (_, i) => `#t${i}`).join(' ');
    const many = checkInstagram({ caption: tags }, vert);
    assert.match(many.ok ? '' : many.errors.join(' '), /30 hashtags/);
    const long = checkInstagram({ caption: 'x'.repeat(2201) }, vert);
    assert.equal(long.ok, false);
    assert.equal(checkInstagram({}, { ...vert, durationSec: 2 }).ok, false);
    assert.equal(checkInstagram({}, { ...vert, durationSec: 901 }).ok, false);
    const wide = checkInstagram({}, { aspect: '16:9', durationSec: 600, size: 100 * MB });
    assert.ok(wide.ok && wide.notes.length === 2 && wide.value.placement === 'reels_and_feed');
  });

  await check('Facebook rules: reels vertical and short, videos any shape', () => {
    assert.ok(checkFacebook({ format: 'reel', description: 'hi', title: 'ignored' }, vert).ok);
    const wideReel = checkFacebook({ format: 'reel' }, { ...vert, aspect: '16:9' });
    assert.match(wideReel.ok ? '' : wideReel.errors[0], /vertical/);
    assert.equal(checkFacebook({ format: 'reel' }, { ...vert, durationSec: 120 }).ok, false);
    const video = checkFacebook({ format: 'video', title: '  Episode   12 ', description: 'About' }, { aspect: '16:9', durationSec: 3600, size: 500 * MB });
    assert.deepEqual(video.ok && video.value, { format: 'video', title: 'Episode 12', description: 'About' });
    assert.equal(defaultFbFormat(vert), 'reel');
    assert.equal(defaultFbFormat({ ...vert, durationSec: 300 }), 'video');
  });

  await check('posting limits wait instead of failing', () => {
    assert.ok(igLimitPlan({ used: 49, total: 50 }, NOW).ok);
    const full = igLimitPlan({ used: 50, total: 50 }, NOW);
    assert.ok(!full.ok && full.error.kind === 'quota' && (full.error as SocialError & { retryAt?: Date }).retryAt?.getTime() === NOW + 3600_000);
    const day = Array.from({ length: 3 }, (_, i) => new Date(NOW - (20 - i) * 3600_000));
    assert.ok(fbReelPlan(day, NOW, 4).ok);
    const reel = fbReelPlan(day, NOW, 3);
    assert.ok(!reel.ok && (reel.error as SocialError & { retryAt?: Date }).retryAt?.getTime() === NOW - 20 * 3600_000 + 86_400_000 + 60_000);
  });

  await check('not set up without META_APP_ID', () => {
    const off = platformStatus(cfg(''), 'instagram');
    assert.deepEqual([off.setUp, off.message], [false, 'Publishing to Instagram is not set up on this server yet.']);
    const on = platformStatus(cfg(), 'facebook');
    assert.ok(on.setUp && /Meta approves Cue/.test(on.reviewNote));
  });
}

async function main(): Promise<void> {
  await oauthChecks();
  await tokenChecks();
  await errorChecks();
  await instagramChecks();
  await facebookChecks();
  await ruleChecks();
  done();
}

main().catch((error: unknown) => { process.stderr.write(`${(error as Error).stack ?? String(error)}\n`); process.exit(1); });
