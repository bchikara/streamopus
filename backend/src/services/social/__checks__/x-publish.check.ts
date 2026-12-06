// Standalone check for X publishing, with stubbed fetch (no network).
//
//   run (from backend/):  npx tsx src/services/social/__checks__/x-publish.check.ts
//
// Asserts: not set up without X_CLIENT_ID/SECRET; the authorize address
// (PKCE S256, state, tweet.write users.read media.write offline.access);
// the code exchange and refresh with HTTP Basic client credentials and the
// verifier, the rotated refresh token, revoke; a token refreshed once on a
// 401 through the shared token layer; the profile (handle, longer limit for
// a paid subscriber); chunked media upload INIT/APPEND/FINALIZE/STATUS;
// the post with media and thread replies; errors sorted (429 waits until
// X's reset, 402/usage-capped explains the plan, 401 auth, duplicate); the
// weighted 280-character rule and the video limits.

import assert from 'node:assert/strict';
import { authUrl, exchangeCode, makePkce, pkceChallenge, refreshTokens, revokeToken } from '../oauth';
import { usesPkce, X_REVOKE_URL, X_TOKEN_URL } from '../oauthLx';
import { isSetUp, platformStatus, type SocialConfig } from '../config';
import { appendMedia, createTweet, finalizeMedia, initMedia, mediaStatus, X_API, xChunkRanges, xFailure, xPostUrl, xProfile } from '../xApi';
import { checkX, lxSourceProblem, xLength } from '../lxRules';
import { fitX } from '../lxPosts';
import { sealTokens, withToken, type TokenDeps } from '../tokens';
import { check, done, stubHttp } from './stub';

const NOW = Date.UTC(2026, 10, 27, 12);
const MB = 1024 * 1024;
const xc = { clientId: 'x-id', clientSecret: 'x-secret', audited: true };
const cfg = (over: Partial<typeof xc> = {}): SocialConfig => ({
  youtube: { clientId: '', clientSecret: '', audited: false, dailyQuota: 10000, uploadUnits: 1600, metricsReserve: 3400 },
  tiktok: { clientId: '', clientSecret: '', audited: false },
  instagram: { clientId: '', clientSecret: '', audited: false }, facebook: { clientId: '', clientSecret: '', audited: false }, metaConfigId: '',
  linkedin: { clientId: '', clientSecret: '', audited: true, orgPosting: false, apiVersion: '202510' },
  x: { ...xc, ...over }, twitch: { clientId: '', clientSecret: '', audited: true }, publicApiUrl: '', frontendUrl: 'https://app.test',
});
const form = (body: string) => Object.fromEntries(new URLSearchParams(body));
const BASIC = `Basic ${Buffer.from('x-id:x-secret').toString('base64')}`;

async function oauthChecks(): Promise<void> {
  await check('not set up without credentials', () => {
    assert.equal(isSetUp(cfg({ clientId: '' }), 'x'), false);
    assert.equal(platformStatus(cfg({ clientSecret: '' }), 'x').message, 'Publishing to X is coming soon to Cue.');
  });

  await check('authorize address: PKCE and scopes', () => {
    assert.equal(usesPkce('x'), true);
    assert.equal(usesPkce('linkedin'), false);
    const { verifier, challenge } = makePkce();
    const u = new URL(authUrl('x', { creds: xc, redirectUri: 'https://api.test/api/social/oauth/x/callback', state: 'st', challenge }));
    assert.equal(u.origin + u.pathname, 'https://x.com/i/oauth2/authorize');
    assert.equal(u.searchParams.get('scope'), 'tweet.read tweet.write users.read media.write offline.access');
    assert.equal(u.searchParams.get('code_challenge'), pkceChallenge(verifier));
    assert.equal(u.searchParams.get('code_challenge_method'), 'S256');
    assert.equal(u.searchParams.get('client_id'), 'x-id');
  });

  await check('exchange, rotated refresh, revoke: Basic client credentials', async () => {
    const s = stubHttp([
      { status: 200, json: { token_type: 'bearer', access_token: 'a1', expires_in: 7200, refresh_token: 'r1', scope: 'tweet.write users.read media.write offline.access tweet.read' } },
      { status: 200, json: { access_token: 'a2', expires_in: 7200, refresh_token: 'r2' } },
      { status: 200, json: { revoked: true } },
    ]);
    const t = await exchangeCode(s.http, 'x', { creds: xc, code: 'c0de', redirectUri: 'r', verifier: 'ver', now: NOW });
    assert.equal(s.sent[0].url, X_TOKEN_URL);
    assert.equal(s.sent[0].headers.authorization, BASIC);
    assert.deepEqual(form(s.sent[0].body), { grant_type: 'authorization_code', code: 'c0de', redirect_uri: 'r', code_verifier: 'ver', client_id: 'x-id' });
    assert.ok(t.scopes.includes('media.write'));
    assert.equal(t.expiresAt.getTime(), NOW + 7200_000);
    const r = await refreshTokens(s.http, 'x', xc, 'r1', NOW);
    assert.equal(r.refreshToken, 'r2', 'X hands a new refresh token');
    assert.equal(await revokeToken(s.http, 'x', xc, 'r2'), true);
    assert.equal(s.sent[2].url, X_REVOKE_URL);
    assert.equal(s.sent[2].headers.authorization, BASIC);
  });

  await check('token layer: a 401 refreshes once and saves the new pair', async () => {
    const s = stubHttp([{ status: 200, json: { access_token: 'fresh', expires_in: 7200, refresh_token: 'r-new' } }]);
    const acc = { platform: 'x' as const, ...sealTokens({ accessToken: 'stale', refreshToken: 'r-old', expiresAt: new Date(NOW + 3600_000), scopes: [] }) };
    const saved: string[] = [];
    const deps: TokenDeps = { http: s.http, cfg: cfg(), now: () => NOW, save: async () => { saved.push('save'); }, lost: async () => { saved.push('lost'); } };
    const used: string[] = [];
    const out = await withToken(acc, deps, async (tok) => {
      used.push(tok);
      if (tok === 'stale') throw xFailure({ status: 401, headers: new Headers() }, {});
      return 'ok';
    });
    assert.equal(out, 'ok');
    assert.deepEqual(used, ['stale', 'fresh']);
    assert.deepEqual(saved, ['save']);
    assert.equal(form(s.sent[0].body).refresh_token, 'r-old');
  });
}

async function apiChecks(): Promise<void> {
  await check('profile: handle and limit', async () => {
    const s = stubHttp([
      { status: 200, json: { data: { id: '99', name: 'Sam', username: 'samtalks', profile_image_url: 'https://p/a.jpg', subscription_type: 'None' } } },
      { status: 200, json: { data: { id: '98', name: 'Pro', username: 'pro', subscription_type: 'Premium' } } },
    ]);
    const p = await xProfile(s.http, 'tok');
    assert.ok(s.sent[0].url.startsWith(`${X_API}/users/me?`));
    assert.deepEqual([p.externalId, p.handle, p.textLimit], ['99', '@samtalks', 280]);
    assert.equal((await xProfile(s.http, 'tok')).textLimit, 25_000);
  });

  await check('media: INIT, APPEND chunks, FINALIZE, STATUS', async () => {
    const size = 9 * MB;
    const ranges = xChunkRanges(size);
    assert.deepEqual(ranges, [[0, 4 * MB - 1], [4 * MB, 8 * MB - 1], [8 * MB, 9 * MB - 1]]);
    const s = stubHttp([
      { status: 200, json: { data: { id: 'm1', media_key: '7_m1', expires_after_secs: 86400 } } },
      { status: 204 }, { status: 204 }, { status: 204 },
      { status: 200, json: { data: { id: 'm1', processing_info: { state: 'pending', check_after_secs: 3 } } } },
      { status: 200, json: { data: { processing_info: { state: 'in_progress', check_after_secs: 5 } } } },
      { status: 200, json: { data: { processing_info: { state: 'succeeded' } } } },
    ]);
    const id = await initMedia(s.http, 'tok', size, 'video/mp4');
    assert.equal(s.sent[0].url, `${X_API}/media/upload/initialize`);
    assert.deepEqual(JSON.parse(s.sent[0].body), { media_type: 'video/mp4', total_bytes: size, media_category: 'tweet_video' });
    const seen: number[] = [];
    await appendMedia(s.http, 'tok', id, size, async (a, b) => Buffer.alloc(b - a + 1), (n) => { seen.push(n); });
    assert.equal(s.sent[1].url, `${X_API}/media/upload/m1/append`);
    assert.deepEqual(seen, [4 * MB, 8 * MB, size]);
    assert.deepEqual(await finalizeMedia(s.http, 'tok', id), { state: 'processing', afterSec: 3 });
    assert.equal(s.sent[4].url, `${X_API}/media/upload/m1/finalize`);
    assert.equal((await mediaStatus(s.http, 'tok', id)).state, 'processing');
    const st = new URL(s.sent[5].url);
    assert.deepEqual([st.searchParams.get('command'), st.searchParams.get('media_id')], ['STATUS', 'm1']);
    assert.deepEqual(await mediaStatus(s.http, 'tok', id), { state: 'ready' });
  });

  await check('post with media, then a reply for a thread', async () => {
    const s = stubHttp([{ status: 201, json: { data: { id: 't1', text: 'hi' } } }, { status: 201, json: { data: { id: 't2' } } }]);
    const first = await createTweet(s.http, 'tok', { text: 'New episode', mediaId: 'm1' });
    assert.deepEqual(JSON.parse(s.sent[0].body), { text: 'New episode', media: { media_ids: ['m1'] } });
    await createTweet(s.http, 'tok', { text: 'Part two', replyTo: first });
    assert.deepEqual(JSON.parse(s.sent[1].body), { text: 'Part two', reply: { in_reply_to_tweet_id: 't1' } });
    assert.equal(xPostUrl('@samtalks', 't1'), 'https://x.com/samtalks/status/t1');
    assert.equal(xPostUrl(undefined, 't1'), 'https://x.com/i/status/t1');
  });

  await check('errors sorted', () => {
    const reset = Math.floor(NOW / 1000) + 900;
    const q = xFailure({ status: 429, headers: new Headers({ 'x-rate-limit-reset': String(reset) }) }, {}, NOW) as Error & { kind: string; retryAt?: Date };
    assert.equal(q.kind, 'quota');
    assert.equal(q.retryAt?.getTime(), reset * 1000);
    assert.equal(xFailure({ status: 402, headers: new Headers() }, { title: 'CreditsDepleted' }).kind, 'fatal');
    assert.match(xFailure({ status: 403, headers: new Headers() }, { reason: 'client-not-enrolled' }).message, /X API plan/);
    assert.equal(xFailure({ status: 401, headers: new Headers() }, {}).kind, 'auth');
    assert.match(xFailure({ status: 403, headers: new Headers() }, { detail: 'You are not allowed to create a Tweet with duplicate content.' }).message, /same post twice/);
    assert.equal(xFailure({ status: 503, headers: new Headers() }, {}).kind, 'transient');
    // A content refusal is X's answer to this post, never a reconnect; a missing permission is.
    assert.equal(xFailure({ status: 403, headers: new Headers() }, { detail: 'You are not permitted to perform this action.' }).kind, 'fatal');
    assert.equal(xFailure({ status: 403, headers: new Headers() }, { title: 'Unsupported Authentication', reason: 'unsupported-authentication' }).kind, 'reconnect');
  });
}

async function ruleChecks(): Promise<void> {
  await check('weighted length and the 280 rule', () => {
    assert.equal(xLength('hello'), 5);
    assert.equal(xLength('see https://example.com/a/very/long/path/that/is/long ok'), 4 + 23 + 3);
    assert.equal(xLength('日本'), 4);
    assert.equal(checkX({ text: 'a'.repeat(280) }).ok, true);
    assert.equal(checkX({ text: 'a'.repeat(281) }).ok, false);
    assert.equal(checkX({ text: 'a'.repeat(281) }, 25_000).ok, true, 'the account limit wins');
    assert.equal(checkX({ text: '' }).ok, false);
    const t = checkX({ text: 'Main', thread: ['two', ' ', 'three'] });
    assert.ok(t.ok && t.value.thread.length === 2);
    assert.ok(xLength(fitX('word '.repeat(100))) <= 280);
  });

  await check('video limits', () => {
    const mp4 = { size: 100 * MB, durationSec: 60, contentType: 'video/mp4' };
    assert.equal(lxSourceProblem('x', mp4), null);
    assert.match(lxSourceProblem('x', { ...mp4, durationSec: 141 }) ?? '', /140 seconds/);
    assert.match(lxSourceProblem('x', { ...mp4, size: 600 * MB }) ?? '', /512 MB/);
    assert.match(lxSourceProblem('x', { ...mp4, contentType: 'video/webm' }) ?? '', /MP4/);
  });
}

async function main(): Promise<void> {
  await oauthChecks();
  await apiChecks();
  await ruleChecks();
  done();
}

main().catch((e: unknown) => { process.stderr.write(`${(e as Error).stack ?? String(e)}\n`); process.exit(1); });
