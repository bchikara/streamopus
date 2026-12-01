// Standalone check for LinkedIn publishing, with stubbed fetch (no network).
//
//   run (from backend/):  npx tsx src/services/social/__checks__/linkedin-publish.check.ts
//
// Asserts: not set up without LINKEDIN_CLIENT_ID/SECRET; the authorize
// address (state, scopes, organization scopes only with the flag, no PKCE);
// the code exchange and refresh (form with client credentials, comma scopes,
// refresh lifetime), revoke; the profile (userinfo, Company Pages from the
// ACL); the Videos API (initialize with owner and size, PUT each range with
// its ETag, finalize with the ETags, status), the post body (little text,
// hashtags, PUBLIC main feed, video media) and its urn from x-restli-id;
// errors sorted (401 auth, 429 waits to midnight UTC, 403 reconnect);
// the post rules (3,000 characters, Company Page only when allowed) and
// the video limits.

import assert from 'node:assert/strict';
import { authUrl, exchangeCode, refreshTokens, revokeToken } from '../oauth';
import { LINKEDIN_REVOKE_URL, LINKEDIN_TOKEN_URL } from '../oauthLx';
import { isSetUp, notSetUpMessage, platformStatus, type SocialConfig } from '../config';
import {
  createPost, finalizeVideo, initializeVideo, LI_API, linkedinFailure, linkedinPostUrl, linkedinProfile, littleText, nextUtcMidnight, uploadVideoParts, videoStatus,
} from '../linkedinApi';
import { checkLinkedin, lxSourceProblem } from '../lxRules';
import { check, done, stubHttp } from './stub';

const NOW = Date.UTC(2026, 10, 27, 12);
const V = '202510';
const li = { clientId: 'li-id', clientSecret: 'li-secret', audited: true, orgPosting: false, apiVersion: V };
const cfg = (over: Partial<typeof li> = {}): SocialConfig => ({
  youtube: { clientId: '', clientSecret: '', audited: false, dailyQuota: 10000, uploadUnits: 1600, metricsReserve: 3400 },
  tiktok: { clientId: '', clientSecret: '', audited: false },
  instagram: { clientId: '', clientSecret: '', audited: false }, facebook: { clientId: '', clientSecret: '', audited: false }, metaConfigId: '',
  linkedin: { ...li, ...over }, x: { clientId: '', clientSecret: '', audited: true }, twitch: { clientId: '', clientSecret: '', audited: true }, publicApiUrl: '', frontendUrl: 'https://app.test',
});
const form = (body: string) => Object.fromEntries(new URLSearchParams(body));

async function oauthChecks(): Promise<void> {
  await check('not set up without credentials', () => {
    const c = cfg({ clientId: '', clientSecret: '' });
    assert.equal(isSetUp(c, 'linkedin'), false);
    assert.equal(platformStatus(c, 'linkedin').message, 'Publishing to LinkedIn is not set up on this server yet.');
    assert.equal(notSetUpMessage('linkedin'), 'Publishing to LinkedIn is not set up on this server yet.');
    assert.equal(isSetUp(cfg(), 'linkedin'), true);
  });

  await check('authorize address: member scopes, state, no PKCE', () => {
    const u = new URL(authUrl('linkedin', { creds: cfg().linkedin, redirectUri: 'https://api.test/api/social/oauth/linkedin/callback', state: 'st' }));
    assert.equal(u.origin + u.pathname, 'https://www.linkedin.com/oauth/v2/authorization');
    assert.equal(u.searchParams.get('scope'), 'openid profile w_member_social');
    assert.equal(u.searchParams.get('state'), 'st');
    assert.equal(u.searchParams.get('code_challenge'), null);
    const org = new URL(authUrl('linkedin', { creds: cfg({ orgPosting: true }).linkedin, redirectUri: 'r', state: 's' }));
    assert.equal(org.searchParams.get('scope'), 'openid profile w_member_social w_organization_social r_organization_admin');
  });

  await check('code exchange and refresh', async () => {
    const s = stubHttp([
      { status: 200, json: { access_token: 'acc', expires_in: 5184000, refresh_token: 'ref', refresh_token_expires_in: 31536000, scope: 'openid,profile,w_member_social' } },
      { status: 200, json: { access_token: 'acc2', expires_in: 5184000 } },
    ]);
    const t = await exchangeCode(s.http, 'linkedin', { creds: li, code: 'c0de', redirectUri: 'r', now: NOW });
    assert.equal(s.sent[0].url, LINKEDIN_TOKEN_URL);
    assert.deepEqual(form(s.sent[0].body), { grant_type: 'authorization_code', code: 'c0de', client_id: 'li-id', client_secret: 'li-secret', redirect_uri: 'r' });
    assert.deepEqual(t.scopes, ['openid', 'profile', 'w_member_social']);
    assert.equal(t.expiresAt.getTime(), NOW + 5184000 * 1000);
    assert.equal(t.refreshExpiresAt?.getTime(), NOW + 31536000 * 1000);
    const r = await refreshTokens(s.http, 'linkedin', li, 'ref', NOW);
    assert.equal(form(s.sent[1].body).grant_type, 'refresh_token');
    assert.equal(r.refreshToken, 'ref', 'LinkedIn keeps the refresh token');
  });

  await check('a refused refresh means reconnect; revoke posts the token', async () => {
    const s = stubHttp([{ status: 400, json: { error: 'invalid_grant', error_description: 'expired' } }, { status: 200 }]);
    await assert.rejects(refreshTokens(s.http, 'linkedin', li, 'ref', NOW), (e: Error & { kind?: string }) => e.kind === 'reconnect');
    assert.equal(await revokeToken(s.http, 'linkedin', li, 'tok'), true);
    assert.equal(s.sent[1].url, LINKEDIN_REVOKE_URL);
    assert.deepEqual(form(s.sent[1].body), { client_id: 'li-id', client_secret: 'li-secret', token: 'tok' });
  });
}

async function apiChecks(): Promise<void> {
  await check('profile with Company Pages', async () => {
    const s = stubHttp([
      { status: 200, json: { sub: 'abc123', name: 'Sam Lee', picture: 'https://p/a.jpg' } },
      { status: 200, json: { elements: [{ organization: 'urn:li:organization:42', role: 'ADMINISTRATOR' }] } },
      { status: 200, json: { localizedName: 'Cue Studio' } },
    ]);
    const p = await linkedinProfile(s.http, 'tok', { version: V, orgPosting: true });
    assert.equal(s.sent[0].url, `${LI_API}/v2/userinfo`);
    assert.equal(s.sent[1].headers['linkedin-version'], V);
    assert.equal(s.sent[1].headers['x-restli-protocol-version'], '2.0.0');
    assert.equal(s.sent[2].url, `${LI_API}/rest/organizations/42`);
    assert.deepEqual(p, { externalId: 'abc123', name: 'Sam Lee', avatarUrl: 'https://p/a.jpg', organizations: [{ urn: 'urn:li:organization:42', name: 'Cue Studio' }] });
  });

  await check('video: initialize, PUT ranges with ETags, finalize, status', async () => {
    const size = 6 * 1024 * 1024;
    const s = stubHttp([
      { status: 200, json: { value: { video: 'urn:li:video:V1', uploadToken: 'ut', uploadInstructions: [{ uploadUrl: 'https://up/1', firstByte: 0, lastByte: 4194303 }, { uploadUrl: 'https://up/2', firstByte: 4194304, lastByte: size - 1 }] } } },
      { status: 200, headers: { etag: 'e1' } }, { status: 200, headers: { etag: 'e2' } },
      { status: 200 },
      { status: 200, json: { status: 'PROCESSING' } }, { status: 200, json: { status: 'AVAILABLE' } },
    ]);
    const up = await initializeVideo(s.http, 'tok', V, 'urn:li:person:abc123', size);
    assert.equal(s.sent[0].url, `${LI_API}/rest/videos?action=initializeUpload`);
    assert.deepEqual(JSON.parse(s.sent[0].body), { initializeUploadRequest: { owner: 'urn:li:person:abc123', fileSizeBytes: size, uploadCaptions: false, uploadThumbnail: false } });
    const seen: number[] = [];
    const etags = await uploadVideoParts(s.http, 'tok', up, async (a, b) => Buffer.alloc(b - a + 1), (n) => { seen.push(n); });
    assert.deepEqual(etags, ['e1', 'e2']);
    assert.equal(s.sent[1].bytes, 4194304);
    assert.equal(s.sent[2].bytes, size - 4194304);
    assert.deepEqual(seen, [4194304, size]);
    await finalizeVideo(s.http, 'tok', V, up, etags);
    assert.deepEqual(JSON.parse(s.sent[3].body), { finalizeUploadRequest: { video: 'urn:li:video:V1', uploadToken: 'ut', uploadedPartIds: ['e1', 'e2'] } });
    assert.deepEqual(await videoStatus(s.http, 'tok', V, 'urn:li:video:V1'), { state: 'processing' });
    assert.equal(s.sent[4].url, `${LI_API}/rest/videos/${encodeURIComponent('urn:li:video:V1')}`);
    assert.deepEqual(await videoStatus(s.http, 'tok', V, 'urn:li:video:V1'), { state: 'available' });
  });

  await check('an upload address that ran out restarts', async () => {
    const s = stubHttp([{ status: 403 }]);
    const up = { video: 'v', uploadToken: '', parts: [{ url: 'https://up/1', first: 0, last: 9 }] };
    await assert.rejects(uploadVideoParts(s.http, 'tok', up, async () => Buffer.alloc(10)), (e: Error & { kind?: string }) => e.kind === 'expired');
  });

  await check('post: little text, hashtag, video, urn', async () => {
    const s = stubHttp([{ status: 201, headers: { 'x-restli-id': 'urn:li:share:77' } }]);
    const urn = await createPost(s.http, 'tok', V, { author: 'urn:li:organization:42', commentary: 'New episode (part 1) #podcast', video: 'urn:li:video:V1', title: 'Episode 12' });
    assert.equal(urn, 'urn:li:share:77');
    const body = JSON.parse(s.sent[0].body) as Record<string, unknown>;
    assert.equal(body.commentary, 'New episode \\(part 1\\) {hashtag|\\#|podcast}');
    assert.equal(body.visibility, 'PUBLIC');
    assert.deepEqual(body.content, { media: { title: 'Episode 12', id: 'urn:li:video:V1' } });
    assert.equal(body.author, 'urn:li:organization:42');
    assert.equal(linkedinPostUrl(urn), 'https://www.linkedin.com/feed/update/urn:li:share:77/');
    assert.equal(littleText('a_b @x'), 'a\\_b \\@x');
  });

  await check('errors sorted', () => {
    assert.equal(linkedinFailure(401, {}).kind, 'auth');
    const q = linkedinFailure(429, {}, NOW) as Error & { kind: string; retryAt?: Date };
    assert.equal(q.kind, 'quota');
    assert.equal(q.retryAt?.toISOString(), nextUtcMidnight(NOW).toISOString());
    assert.equal(q.retryAt?.toISOString(), '2026-11-28T00:00:00.000Z');
    assert.equal(linkedinFailure(403, { message: 'ACCESS_DENIED' }).kind, 'reconnect');
    assert.equal(linkedinFailure(503, {}).kind, 'transient');
    assert.equal(linkedinFailure(422, { message: 'Content is a duplicate' }).message, 'LinkedIn says this is the same as a recent post. Change the text and try again.');
  });
}

async function ruleChecks(): Promise<void> {
  await check('rules: commentary length and Company Page', () => {
    const opts = { orgPosting: false, organizations: [{ urn: 'urn:li:organization:42' }], fallbackTitle: 'Episode' };
    const ok = checkLinkedin({ commentary: ' Hello ', author: 'member' }, opts);
    assert.ok(ok.ok && ok.value.commentary === 'Hello' && ok.value.title === 'Episode');
    assert.equal(checkLinkedin({ commentary: 'x'.repeat(3001) }, opts).ok, false);
    assert.equal(checkLinkedin({ author: 'urn:li:organization:42' }, opts).ok, false, 'pages need the flag');
    assert.equal(checkLinkedin({ author: 'urn:li:organization:42' }, { ...opts, orgPosting: true }).ok, true);
    assert.equal(checkLinkedin({ author: 'urn:li:organization:9' }, { ...opts, orgPosting: true }).ok, false, 'only pages they administer');
  });

  await check('rules: video limits', () => {
    const mp4 = { size: 50 * 1024 * 1024, durationSec: 60, contentType: 'video/mp4' };
    assert.equal(lxSourceProblem('linkedin', mp4), null);
    assert.match(lxSourceProblem('linkedin', { ...mp4, durationSec: 31 * 60 }) ?? '', /30 minutes/);
    assert.match(lxSourceProblem('linkedin', { ...mp4, size: 600 * 1024 * 1024 }) ?? '', /500 MB/);
    assert.match(lxSourceProblem('linkedin', { ...mp4, contentType: 'video/webm' }) ?? '', /MP4/);
  });
}

async function main(): Promise<void> {
  await oauthChecks();
  await apiChecks();
  await ruleChecks();
  done();
}

main().catch((e: unknown) => { process.stderr.write(`${(e as Error).stack ?? String(e)}\n`); process.exit(1); });
