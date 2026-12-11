// Standalone check for going live by signing in (stream-oauth-connect), with stubbed fetch (no network).
//
//   run (from backend/):  npx tsx src/services/social/__checks__/stream-connect.check.ts
//
// Asserts: scopes per purpose (YouTube live = youtube.force-ssl, Twitch =
// stream key + manage broadcast) and which grants count; Twitch's authorize
// address, code exchange (scope sent as a list), dead refresh = reconnect,
// revoke; Helix calls carry Client-Id and the bearer token, the title is cut
// to 140, a missing scope reads as "reconnect"; YouTube reuses a known
// stream, makes one when it is gone, makes the broadcast with privacy,
// made-for-kids, auto start/stop and a title without < > cut to 100, binds
// it; plain words for live not enabled (with YouTube's help page), missing
// scope and quota; ending transitions a live broadcast, deletes one that
// never went live and leaves a finished one alone; title falls back to the
// show's name; the not-set-up line says a stream key still works.

import assert from 'node:assert/strict';
import { authUrl, exchangeCode, grants, refreshTokens, revokeToken, scopesFor, supports, TWITCH_REVOKE_URL, TWITCH_TOKEN_URL } from '../oauth';
import { notSetUpMessage, platformStatus, socialConfig } from '../config';
import { connectPurposes } from '../accounts';
import { twitchCategories, twitchSetChannel, twitchStreamKey, twitchUser, TWITCH_TITLE_MAX } from '../twitchApi';
import { completeBroadcast, createBroadcast, ensureStream, liveFailure, YT_ENABLE_LIVE_HELP } from '../youtubeLive';
import { liveMeta } from '../liveConnect';
import { SocialError } from '../types';
import { check, done, stubHttp } from './stub';

const creds = { clientId: 'twid', clientSecret: 'twsecret', audited: true };
const YT = 'https://www.googleapis.com/auth/';
const NOW = Date.UTC(2026, 10, 30, 18);

async function rejects(p: Promise<unknown>, kind: string, re?: RegExp): Promise<SocialError> {
  try { await p; } catch (e) {
    assert.ok(e instanceof SocialError, `expected SocialError, got ${String(e)}`);
    assert.equal(e.kind, kind);
    if (re) assert.match(e.message, re);
    return e;
  }
  throw new Error('expected a rejection');
}

async function scopes(): Promise<void> {
  await check('scopes per purpose', () => {
    assert.deepEqual(scopesFor('youtube', ['live']), [`${YT}youtube.force-ssl`]);
    assert.deepEqual(scopesFor('youtube', ['publish', 'live']), [`${YT}youtube.upload`, `${YT}youtube.readonly`, `${YT}youtube.force-ssl`]);
    assert.deepEqual(scopesFor('twitch', ['live']), ['channel:read:stream_key', 'channel:manage:broadcast', 'channel:manage:schedule']);
    assert.equal(supports('tiktok', 'live'), false);
    assert.equal(supports('twitch', 'publish'), false);
    assert.deepEqual(connectPurposes('youtube', 'live'), ['live']);
    assert.deepEqual(connectPurposes('youtube', ['publish', 'live', 'nope']), ['publish', 'live']);
    assert.deepEqual(connectPurposes('twitch', undefined), ['live']);
    assert.deepEqual(connectPurposes('tiktok', 'live'), ['publish']);
  });
  await check('which grants count', () => {
    assert.equal(grants('youtube', [`${YT}youtube.upload`, `${YT}youtube.readonly`], 'live'), false);
    assert.equal(grants('youtube', [`${YT}youtube.force-ssl`], 'live'), true);
    assert.equal(grants('youtube', [`${YT}youtube`], 'live'), true);
    assert.equal(grants('youtube', [`${YT}youtube.upload`], 'publish'), true);
    assert.equal(grants('youtube', [`${YT}youtube.force-ssl`], 'publish'), false);
    assert.equal(grants('twitch', ['channel:read:stream_key'], 'live'), false);
    assert.equal(grants('twitch', ['channel:read:stream_key', 'channel:manage:broadcast'], 'live'), true);
    assert.equal(grants('twitch', ['channel:read:stream_key', 'channel:manage:broadcast'], 'publish'), false);
  });
  await check('not set up says the key still works', () => {
    assert.equal(notSetUpMessage('twitch'), 'Going live on Twitch by signing in is coming soon to Cue. A stream key works now.');
    assert.equal(notSetUpMessage('youtube'), 'Publishing to YouTube is coming soon to Cue.');
    assert.match(notSetUpMessage('youtube', 'live'), /^Going live on YouTube by signing in/);
  });
  await check('platform status carries the live wording for the Setups editor', () => {
    const cfg = socialConfig();
    const off = { ...cfg, youtube: { ...cfg.youtube, clientId: '', clientSecret: '' }, twitch: { ...creds } };
    assert.equal(platformStatus(off, 'youtube').liveMessage, 'Going live on YouTube by signing in is coming soon to Cue. A stream key works now.');
    assert.equal(platformStatus(off, 'youtube').message, 'Publishing to YouTube is coming soon to Cue.');
    assert.equal(platformStatus(off, 'twitch').liveMessage, '');
  });
}

async function twitchOAuth(): Promise<void> {
  await check('twitch authorize address', () => {
    const u = new URL(authUrl('twitch', { creds, redirectUri: 'https://api.test/api/social/oauth/twitch/callback', state: 'st', scopes: scopesFor('twitch', ['live']) }));
    assert.equal(u.origin + u.pathname, 'https://id.twitch.tv/oauth2/authorize');
    assert.equal(u.searchParams.get('client_id'), 'twid');
    assert.equal(u.searchParams.get('scope'), 'channel:read:stream_key channel:manage:broadcast channel:manage:schedule');
    assert.equal(u.searchParams.get('state'), 'st');
    assert.equal(u.searchParams.get('force_verify'), 'true');
    assert.equal(u.searchParams.get('response_type'), 'code');
  });
  await check('youtube live connect asks for force-ssl', () => {
    const u = new URL(authUrl('youtube', { creds, redirectUri: 'https://api.test/cb', state: 's', challenge: 'c', scopes: scopesFor('youtube', ['live']) }));
    assert.equal(u.searchParams.get('scope'), `${YT}youtube.force-ssl`);
    assert.equal(u.searchParams.get('include_granted_scopes'), 'true');
  });
  await check('twitch code exchange, scope as a list', async () => {
    const s = stubHttp([{ status: 200, json: { access_token: 'tw-a', refresh_token: 'tw-r', expires_in: 14000, scope: ['channel:read:stream_key', 'channel:manage:broadcast'], token_type: 'bearer' } }]);
    const t = await exchangeCode(s.http, 'twitch', { creds, code: 'abc', redirectUri: 'https://api.test/cb', now: NOW });
    assert.equal(s.sent[0].url, TWITCH_TOKEN_URL);
    const form = new URLSearchParams(s.sent[0].body);
    assert.deepEqual([form.get('client_id'), form.get('client_secret'), form.get('code'), form.get('grant_type'), form.get('code_verifier')], ['twid', 'twsecret', 'abc', 'authorization_code', null]);
    assert.deepEqual(t.scopes, ['channel:read:stream_key', 'channel:manage:broadcast']);
    assert.equal(t.expiresAt.getTime(), NOW + 14000 * 1000);
    assert.equal(t.refreshToken, 'tw-r');
  });
  await check('twitch dead refresh token means reconnect', async () => {
    const s = stubHttp([{ status: 400, json: { status: 400, message: 'Invalid refresh token' } }]);
    await rejects(refreshTokens(s.http, 'twitch', creds, 'old'), 'reconnect', /Reconnect/);
    const s2 = stubHttp([{ status: 200, json: { access_token: 'n', refresh_token: 'n-r', expires_in: 100, scope: ['channel:read:stream_key'] } }]);
    const t = await refreshTokens(s2.http, 'twitch', creds, 'old', NOW);
    assert.equal(t.refreshToken, 'n-r');
  });
  await check('twitch revoke', async () => {
    const s = stubHttp([{ status: 200 }]);
    assert.equal(await revokeToken(s.http, 'twitch', creds, 'tok'), true);
    assert.equal(s.sent[0].url, TWITCH_REVOKE_URL);
    assert.deepEqual(Object.fromEntries(new URLSearchParams(s.sent[0].body)), { client_id: 'twid', token: 'tok' });
  });
}

async function helix(): Promise<void> {
  await check('twitch user, key, title and category', async () => {
    const s = stubHttp([
      { status: 200, json: { data: [{ id: '4411', login: 'cuecast', display_name: 'CueCast', profile_image_url: 'https://img.test/p.png' }] } },
      { status: 200, json: { data: [{ stream_key: 'live_4411_abc' }] } },
      { status: 204 },
      { status: 200, json: { data: [{ id: '509658', name: 'Just Chatting' }, { id: '', name: 'bad' }] } },
    ]);
    const me = await twitchUser(s.http, 'twid', 'tok');
    assert.deepEqual(me, { externalId: '4411', name: 'CueCast', handle: 'cuecast', avatarUrl: 'https://img.test/p.png' });
    assert.equal(await twitchStreamKey(s.http, 'twid', 'tok', '4411'), 'live_4411_abc');
    await twitchSetChannel(s.http, 'twid', 'tok', '4411', { title: `  ${'x'.repeat(200)} `, categoryId: '509658' });
    const cats = await twitchCategories(s.http, 'twid', 'tok', 'chatting');
    assert.deepEqual(cats, [{ id: '509658', name: 'Just Chatting' }]);
    for (const r of s.sent) { assert.equal(r.headers['client-id'], 'twid'); assert.equal(r.headers.authorization, 'Bearer tok'); }
    assert.equal(s.sent[1].url, 'https://api.twitch.tv/helix/streams/key?broadcaster_id=4411');
    assert.equal(s.sent[2].method, 'PATCH');
    assert.equal(s.sent[2].url, 'https://api.twitch.tv/helix/channels?broadcaster_id=4411');
    const body = JSON.parse(s.sent[2].body) as { title: string; game_id: string };
    assert.equal(body.title.length, TWITCH_TITLE_MAX);
    assert.equal(body.game_id, '509658');
    assert.match(s.sent[3].url, /search\/categories\?first=10&query=chatting$/);
  });
  await check('twitch failures in plain words', async () => {
    await rejects(twitchStreamKey(stubHttp([{ status: 401, json: { error: 'Unauthorized', status: 401, message: 'Missing scope: channel:read:stream_key' } }]).http, 'twid', 'tok', '1'), 'reconnect', /Reconnect Twitch/);
    await rejects(twitchStreamKey(stubHttp([{ status: 401, json: { message: 'Invalid OAuth token' } }]).http, 'twid', 'tok', '1'), 'auth');
    await rejects(twitchStreamKey(stubHttp([{ status: 503 }]).http, 'twid', 'tok', '1'), 'transient');
    await rejects(twitchSetChannel(stubHttp([{ status: 400, json: { message: 'The title contains disallowed words.' } }]).http, 'twid', 'tok', '1', { title: 'x' }), 'fatal', /disallowed words/);
    await rejects(twitchUser(stubHttp([new Error('offline')]).http, 'twid', 'tok'), 'transient');
    const s = stubHttp([]);
    await twitchSetChannel(s.http, 'twid', 'tok', '1', { title: '   ' });
    assert.equal(s.sent.length, 0);
    assert.deepEqual(await twitchCategories(s.http, 'twid', 'tok', '  '), []);
  });
}

const ingest = (id: string) => ({ id, cdn: { ingestionInfo: { ingestionAddress: 'rtmp://a.rtmp.youtube.com/live2', streamName: `key-${id}` } } });

async function youtube(): Promise<void> {
  await check('youtube reuses the known stream', async () => {
    const s = stubHttp([{ status: 200, json: { items: [ingest('S1')] } }]);
    assert.deepEqual(await ensureStream(s.http, 'tok', 'S1'), { streamId: 'S1', url: 'rtmp://a.rtmp.youtube.com/live2', key: 'key-S1', created: false });
    assert.equal(s.sent.length, 1);
    assert.match(s.sent[0].url, /liveStreams\?part=id,cdn&id=S1$/);
  });
  await check('youtube makes a reusable stream when the known one is gone', async () => {
    const s = stubHttp([{ status: 200, json: { items: [] } }, { status: 200, json: ingest('S2') }]);
    const r = await ensureStream(s.http, 'tok', 'S1');
    assert.equal(r.created, true);
    assert.equal(r.streamId, 'S2');
    assert.equal(s.sent[1].method, 'POST');
    const body = JSON.parse(s.sent[1].body) as { cdn: { ingestionType: string; resolution: string }; contentDetails: { isReusable: boolean } };
    assert.deepEqual([body.cdn.ingestionType, body.cdn.resolution, body.contentDetails.isReusable], ['rtmp', 'variable', true]);
  });
  await check('youtube broadcast: settings, cleaned title, bound', async () => {
    const s = stubHttp([{ status: 200, json: { id: 'B1' } }, { status: 200, json: { id: 'B1' } }]);
    const r = await createBroadcast(s.http, 'tok', 'S2', { title: `<b>Ep 12</b> ${'y'.repeat(120)}`, description: 'About <this>', privacy: 'unlisted', madeForKids: false, now: NOW });
    assert.deepEqual(r, { broadcastId: 'B1', watchUrl: 'https://www.youtube.com/watch?v=B1' });
    const b = JSON.parse(s.sent[0].body) as { snippet: { title: string; description: string; scheduledStartTime: string }; status: Record<string, unknown>; contentDetails: Record<string, unknown> };
    assert.equal(b.snippet.title.length, 100);
    assert.ok(!/[<>]/.test(b.snippet.title + b.snippet.description));
    assert.equal(b.snippet.scheduledStartTime, new Date(NOW).toISOString());
    assert.deepEqual(b.status, { privacyStatus: 'unlisted', selfDeclaredMadeForKids: false });
    assert.equal(b.contentDetails.enableAutoStart, true);
    assert.equal(b.contentDetails.enableAutoStop, true);
    assert.match(s.sent[1].url, /liveBroadcasts\/bind\?part=id,contentDetails&id=B1&streamId=S2$/);
    assert.equal(s.sent[1].method, 'POST');
  });
  await check('youtube refusals in plain words', async () => {
    const err = (reason: string, status = 403) => ({ status, json: { error: { code: status, message: 'm', errors: [{ reason }] } } });
    const e = await rejects(createBroadcast(stubHttp([err('liveStreamingNotEnabled')]).http, 'tok', 'S', { title: 't', description: '', privacy: 'public', madeForKids: false }), 'fatal', /not turned on for this YouTube channel/);
    assert.equal(e.reason, 'liveStreamingNotEnabled');
    assert.match(YT_ENABLE_LIVE_HELP, /^https:\/\/support\.google\.com\/youtube\//);
    assert.equal(liveFailure(403, err('insufficientPermissions').json).kind, 'reconnect');
    assert.equal(liveFailure(403, err('quotaExceeded').json).kind, 'quota');
    assert.equal(liveFailure(401, {}).kind, 'auth');
    assert.equal(liveFailure(500, {}).kind, 'transient');
    assert.match(liveFailure(403, err('livePermissionBlocked').json).message, /blocked live streaming/);
  });
  await check('ending: live ends, never-live is removed, finished is left', async () => {
    const st = (life: string) => ({ status: 200, json: { items: [{ id: 'B', status: { lifeCycleStatus: life } }] } });
    const live = stubHttp([st('live'), { status: 200, json: { id: 'B' } }]);
    assert.equal(await completeBroadcast(live.http, 'tok', 'B'), 'ended');
    assert.match(live.sent[1].url, /transition\?part=status&broadcastStatus=complete&id=B$/);
    const ready = stubHttp([st('ready'), { status: 204 }]);
    assert.equal(await completeBroadcast(ready.http, 'tok', 'B'), 'removed');
    assert.equal(ready.sent[1].method, 'DELETE');
    const doneOne = stubHttp([st('complete')]);
    assert.equal(await completeBroadcast(doneOne.http, 'tok', 'B'), 'already');
    assert.equal(doneOne.sent.length, 1);
    const raced = stubHttp([st('liveStarting'), { status: 403, json: { error: { errors: [{ reason: 'redundantTransition' }] } } }]);
    assert.equal(await completeBroadcast(raced.http, 'tok', 'B'), 'already');
  });
  await check('title falls back to the show name', () => {
    assert.deepEqual(liveMeta({}, 'Weekly show'), { title: 'Weekly show', description: '' });
    assert.deepEqual(liveMeta({ title: '  Ep 3 ', description: ' hi ' }, 'Weekly show'), { title: 'Ep 3', description: 'hi' });
    assert.equal(liveMeta({ title: '' }, '').title, 'Live on Cue');
  });
}

async function main(): Promise<void> {
  await scopes();
  await twitchOAuth();
  await helix();
  await youtube();
  done();
}

main().catch((e) => { process.stderr.write(`${(e as Error).stack ?? String(e)}\n`); process.exit(1); });
