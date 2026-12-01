// Standalone check for connecting accounts, with stubbed fetch (no network).
//
//   run (from backend/):  npx tsx src/services/social/__checks__/social-oauth.check.ts
//
// Asserts: the Google authorize address carries PKCE S256, state, offline
// access and the upload scope; the PKCE challenge matches RFC 7636's example;
// TikTok's carries client_key, state and its three publishing scopes (results ask for video.list on their own); the code exchange
// sends the verifier; a token close to running out is refreshed (and saved
// sealed) while a fresh one is not; a dead refresh token marks the account
// "reconnect"; a 401 refreshes once and repeats the call; revoke posts the
// token; sealed tokens open again, hide the plain text, refuse tampering, and
// use SOCIAL_TOKEN_SECRET when set.

import assert from 'node:assert/strict';
import { env } from '../../../config/env';
import { open, seal } from '../../../utils/secretBox';
import { authUrl, exchangeCode, makePkce, pkceChallenge, revokeToken, GOOGLE_REVOKE_URL, GOOGLE_TOKEN_URL, TIKTOK_TOKEN_URL } from '../oauth';
import { accessToken, openToken, sealTokens, withToken, type TokenDeps, type TokenHolder } from '../tokens';
import type { SocialConfig } from '../config';
import { SocialError } from '../types';
import { check, done, stubHttp } from './stub';

const creds = { clientId: 'cid', clientSecret: 'csecret', audited: false };
const cfg: SocialConfig = { youtube: { ...creds, dailyQuota: 10000, uploadUnits: 1600, metricsReserve: 3400 }, tiktok: { clientId: 'ckey', clientSecret: 'tsecret', audited: false }, twitch: { clientId: 'twid', clientSecret: 'twsecret', audited: true }, instagram: { clientId: 'mid', clientSecret: 'msecret', audited: false }, facebook: { clientId: 'mid', clientSecret: 'msecret', audited: false }, linkedin: { clientId: '', clientSecret: '', audited: true, orgPosting: false, apiVersion: '202510' }, x: { clientId: '', clientSecret: '', audited: true }, metaConfigId: '', publicApiUrl: '', frontendUrl: 'https://app.test' };
const NOW = Date.UTC(2026, 10, 27, 12);

function holder(expiresInMs: number, refresh = true): TokenHolder {
  return { platform: 'youtube', ...sealTokens({ accessToken: 'old-access', refreshToken: refresh ? 'the-refresh' : undefined, expiresAt: new Date(NOW + expiresInMs), scopes: [] }) };
}

function deps(http: TokenDeps['http'], log: string[]): TokenDeps {
  return { http, cfg, now: () => NOW, save: async () => { log.push('save'); }, lost: async (m) => { log.push(`lost:${m}`); } };
}

async function main(): Promise<void> {
  await check('google authorize address', () => {
    const { verifier, challenge } = makePkce();
    assert.match(verifier, /^[A-Za-z0-9_-]{43}$/);
    const u = new URL(authUrl('youtube', { creds, redirectUri: 'https://api.test/api/social/oauth/youtube/callback', state: 'st8', challenge }));
    assert.equal(u.origin + u.pathname, 'https://accounts.google.com/o/oauth2/v2/auth');
    const q = u.searchParams;
    assert.equal(q.get('client_id'), 'cid');
    assert.equal(q.get('response_type'), 'code');
    assert.equal(q.get('state'), 'st8');
    assert.equal(q.get('code_challenge'), challenge);
    assert.equal(q.get('code_challenge_method'), 'S256');
    assert.equal(q.get('access_type'), 'offline');
    assert.equal(q.get('prompt'), 'consent');
    assert.ok(q.get('scope')?.split(' ').includes('https://www.googleapis.com/auth/youtube.upload'));
    assert.equal(q.get('redirect_uri'), 'https://api.test/api/social/oauth/youtube/callback');
  });

  await check('PKCE challenge is RFC 7636 S256', () => {
    assert.equal(pkceChallenge('dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk'), 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM');
  });

  await check('tiktok authorize address', () => {
    const q = new URL(authUrl('tiktok', { creds: cfg.tiktok, redirectUri: 'https://api.test/cb', state: 's2' })).searchParams;
    assert.equal(q.get('client_key'), 'ckey');
    assert.equal(q.get('state'), 's2');
    assert.deepEqual(q.get('scope')?.split(','), ['user.info.basic', 'video.upload', 'video.publish']);
  });

  await check('code exchange sends the verifier', async () => {
    const s = stubHttp([{ status: 200, json: { access_token: 'a1', refresh_token: 'r1', expires_in: 3599, scope: 'https://www.googleapis.com/auth/youtube.upload' } }]);
    const t = await exchangeCode(s.http, 'youtube', { creds, code: 'c0de', redirectUri: 'https://api.test/cb', verifier: 'v3rifier', now: NOW });
    assert.equal(s.sent[0].url, GOOGLE_TOKEN_URL);
    const form = new URLSearchParams(s.sent[0].body);
    assert.equal(form.get('code_verifier'), 'v3rifier');
    assert.equal(form.get('grant_type'), 'authorization_code');
    assert.equal(form.get('client_secret'), 'csecret');
    assert.equal(t.accessToken, 'a1');
    assert.equal(t.refreshToken, 'r1');
    assert.equal(t.expiresAt.getTime(), NOW + 3599_000);
  });

  await check('tiktok exchange: client_key, no verifier, refresh expiry', async () => {
    const s = stubHttp([{ status: 200, json: { access_token: 'ta', refresh_token: 'tr', expires_in: 86400, refresh_expires_in: 31536000, scope: 'user.info.basic,video.upload' } }]);
    const t = await exchangeCode(s.http, 'tiktok', { creds: cfg.tiktok, code: 'x', redirectUri: 'https://api.test/cb', now: NOW });
    assert.equal(s.sent[0].url, TIKTOK_TOKEN_URL);
    const form = new URLSearchParams(s.sent[0].body);
    assert.equal(form.get('client_key'), 'ckey');
    assert.equal(form.get('code_verifier'), null);
    assert.equal(t.refreshExpiresAt?.getTime(), NOW + 31536000_000);
    assert.deepEqual(t.scopes, ['user.info.basic', 'video.upload']);
  });

  await check('fresh token is used as is', async () => {
    const s = stubHttp([]);
    const log: string[] = [];
    assert.equal(await accessToken(holder(30 * 60_000), deps(s.http, log)), 'old-access');
    assert.equal(s.sent.length, 0);
  });

  await check('token near expiry is refreshed and saved sealed', async () => {
    const s = stubHttp([{ status: 200, json: { access_token: 'new-access', expires_in: 3600 } }]);
    const log: string[] = [];
    const h = holder(2 * 60_000);
    assert.equal(await accessToken(h, deps(s.http, log)), 'new-access');
    assert.equal(new URLSearchParams(s.sent[0].body).get('grant_type'), 'refresh_token');
    assert.equal(new URLSearchParams(s.sent[0].body).get('refresh_token'), 'the-refresh');
    assert.deepEqual(log, ['save']);
    assert.equal(openToken(h.accessSealed), 'new-access');
    assert.equal(openToken(h.refreshSealed ?? ''), 'the-refresh', 'Google keeps the old refresh token');
  });

  await check('dead refresh token marks the account reconnect', async () => {
    const s = stubHttp([{ status: 400, json: { error: 'invalid_grant', error_description: 'Token has been expired or revoked.' } }]);
    const log: string[] = [];
    await assert.rejects(accessToken(holder(-1000), deps(s.http, log)), (e: unknown) => e instanceof SocialError && e.kind === 'reconnect');
    assert.ok(log[0]?.startsWith('lost:'));
  });

  await check('refresh server error is retryable, not reconnect', async () => {
    const s = stubHttp([{ status: 503, json: { error: 'backend' } }]);
    const log: string[] = [];
    await assert.rejects(accessToken(holder(-1000), deps(s.http, log)), (e: unknown) => e instanceof SocialError && e.kind === 'transient');
    assert.deepEqual(log, []);
  });

  await check('401 refreshes once and repeats the call', async () => {
    const s = stubHttp([{ status: 200, json: { access_token: 'second', expires_in: 3600 } }]);
    const log: string[] = [];
    const seen: string[] = [];
    const out = await withToken(holder(30 * 60_000), deps(s.http, log), async (t) => {
      seen.push(t);
      if (t === 'old-access') throw new SocialError('auth', 'expired', 401);
      return 'ok';
    });
    assert.equal(out, 'ok');
    assert.deepEqual(seen, ['old-access', 'second']);
  });

  await check('revoke posts the token', async () => {
    const s = stubHttp([{ status: 200, json: {} }]);
    assert.equal(await revokeToken(s.http, 'youtube', creds, 'tok'), true);
    assert.equal(s.sent[0].url, GOOGLE_REVOKE_URL);
    assert.equal(new URLSearchParams(s.sent[0].body).get('token'), 'tok');
    const bad = stubHttp([new Error('offline')]);
    assert.equal(await revokeToken(bad.http, 'tiktok', cfg.tiktok, 'tok'), false);
  });

  await check('encrypted storage round trip', () => {
    const sealed = sealTokens({ accessToken: 'ya29.secret-access', refreshToken: '1//secret-refresh', expiresAt: new Date(NOW), scopes: [] });
    assert.ok(!sealed.accessSealed.includes('secret'));
    assert.notEqual(seal('same', 'platform-tokens'), seal('same', 'platform-tokens'), 'fresh IV each time');
    assert.equal(openToken(sealed.accessSealed), 'ya29.secret-access');
    assert.equal(openToken(sealed.refreshSealed ?? ''), '1//secret-refresh');
    const raw = Buffer.from(sealed.accessSealed, 'base64');
    raw[raw.length - 1] ^= 1;
    assert.throws(() => openToken(raw.toString('base64')));
  });

  await check('SOCIAL_TOKEN_SECRET gives platform tokens their own key', () => {
    const before = env.SOCIAL_TOKEN_SECRET;
    try {
      env.SOCIAL_TOKEN_SECRET = 'a-separate-secret-for-checks';
      const sealed = seal('t', 'platform-tokens');
      assert.equal(open(sealed, 'platform-tokens'), 't');
      assert.throws(() => open(sealed, 'stream-keys'));
    } finally {
      env.SOCIAL_TOKEN_SECRET = before;
    }
  });

  done();
}

main().catch((error: unknown) => { process.stderr.write(`${(error as Error).stack ?? String(error)}\n`); process.exit(1); });
