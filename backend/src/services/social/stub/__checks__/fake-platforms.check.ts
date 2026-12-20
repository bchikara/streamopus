// Standalone check for the in-process fake of the six publishing platforms (no network, no Mongo, no Redis).
//
//   run (from backend/):  npx tsx src/services/social/stub/__checks__/fake-platforms.check.ts
//
// Drives the real adapter API functions against fakePlatformHttp(): each
// platform exchanges a code, reads its profile (the same id on a reconnect)
// and publishes; 'expired' and 'revoked' make API calls fail (auth) and the
// refresh fail (reconnect) until a new code exchange; 'transient' x2 fails
// the publish start twice (transient) then works; 'policy' gives 'fatal'.
// Prints the kind each platform's mapping produced.

import assert from 'node:assert/strict';
import { exchangeCode, refreshTokens, revokeToken } from '../../oauth';
import { lxTokenFailure } from '../../oauthLx';
import { youtubeChannel, youtubeLink, youtubeProcessing } from '../../youtubeApi';
import { CHUNK_UNIT, resumableUpload, startSession, type UploadDeps, type VideoMeta } from '../../youtubeUpload';
import { creatorInfo, initUpload, publishStatus, tiktokFailure, tiktokProfile, uploadChunks } from '../../tiktokApi';
import { metaDestinations, refreshMeta } from '../../metaOAuth';
import { fbReel, fbVideoFromUrl, fbVideoStatus, igContainerStatus, igCreateContainer, igPermalink, igPublish, igPublishingLimit } from '../../metaPublish';
import { createPost, finalizeVideo, initializeVideo, linkedinPostUrl, linkedinProfile, personUrn, uploadVideoParts, videoStatus } from '../../linkedinApi';
import { appendMedia, createTweet, finalizeMedia, initMedia, mediaStatus, xFailure, xPostUrl, xProfile } from '../../xApi';
import { PUBLISH_PLATFORMS, SocialError, type PublishPlatform, type ReadRange } from '../../types';
import { check, done } from '../../__checks__/stub';
import { youtubeComments } from '../../../engage/youtubeComments';
import { stubCommentReplies } from '../fakeYoutubeComments';
import { fakePlatformHttp, resetStub, setStubFault, STUB_LINKEDIN, STUB_META, STUB_TIKTOK, STUB_X, STUB_YOUTUBE, stubAuthorizeRedirect, stubFaults } from '../fakePlatforms';

const http = fakePlatformHttp();
const creds = { clientId: 'cid', clientSecret: 'csecret', audited: true };
const liCreds = { ...creds, orgPosting: false, apiVersion: '202510' };
const LI_VERSION = '202510';
const cb = (p: PublishPlatform): string => `https://api.test/api/social/oauth/${p}/callback`;
const read: ReadRange = async (start, end) => Buffer.alloc(end - start + 1);
const meta: VideoMeta = { title: 'Stub', description: 'd', tags: [], categoryId: '22', privacy: 'private', madeForKids: false };

function codeFor(p: PublishPlatform): string {
  const to = stubAuthorizeRedirect(p, { state: 'st', redirect_uri: cb(p) });
  assert.ok(to);
  return new URL(to).searchParams.get('code') ?? '';
}

async function kindOf(run: () => Promise<unknown>): Promise<string> {
  try { await run(); return 'ok'; } catch (e) { return e instanceof SocialError ? e.kind : `error:${(e as Error).message}`; }
}

interface Conn { access: string; refresh: string; externalId: string; pageId?: string }
interface Driver {
  connect: () => Promise<Conn>;
  publish: (c: Conn) => Promise<string>;
  apiCall: (c: Conn) => Promise<unknown>;
  refresh: (c: Conn) => Promise<unknown>;
  start: (c: Conn) => Promise<unknown>;
}

const ytDeps = (c: Conn): UploadDeps => ({ http, token: async () => c.access, read, chunkBytes: CHUNK_UNIT });

const youtube: Driver = {
  async connect() {
    const t = await exchangeCode(http, 'youtube', { creds, code: codeFor('youtube'), redirectUri: cb('youtube'), verifier: 'v' });
    return { access: t.accessToken, refresh: t.refreshToken ?? '', externalId: (await youtubeChannel(http, t.accessToken)).externalId };
  },
  async publish(c) {
    const id = await resumableUpload(ytDeps(c), { meta, total: 600_000, contentType: 'video/mp4', saveSession: async () => undefined });
    assert.deepEqual(await youtubeProcessing(http, c.access, id), { state: 'done', privacy: 'private' });
    return youtubeLink(id, false);
  },
  apiCall: (c) => youtubeChannel(http, c.access),
  refresh: (c) => refreshTokens(http, 'youtube', creds, c.refresh),
  start: (c) => startSession(ytDeps(c), meta, 1000, 'video/mp4'),
};

const direct = { caption: 'hi', privacy: 'SELF_ONLY', disableComment: false, disableDuet: false, disableStitch: false };
const tiktok: Driver = {
  async connect() {
    const t = await exchangeCode(http, 'tiktok', { creds, code: codeFor('tiktok'), redirectUri: cb('tiktok') });
    return { access: t.accessToken, refresh: t.refreshToken ?? '', externalId: (await tiktokProfile(http, t.accessToken)).externalId };
  },
  async publish(c) {
    assert.ok((await creatorInfo(http, c.access)).privacyOptions.includes('SELF_ONLY'));
    const size = 1_000_000;
    const up = await initUpload(http, c.access, size, direct);
    await uploadChunks(http, up.uploadUrl, size, 'video/mp4', read);
    const st = await publishStatus(http, c.access, up.publishId);
    assert.equal(st.state, 'published');
    const inbox = await initUpload(http, c.access, size, null);
    await uploadChunks(http, inbox.uploadUrl, size, 'video/mp4', read);
    assert.deepEqual(await publishStatus(http, c.access, inbox.publishId), { state: 'inbox' });
    return `https://www.tiktok.com/@${STUB_TIKTOK.username}/video/${st.state === 'published' ? st.postId ?? '' : ''}`;
  },
  apiCall: (c) => tiktokProfile(http, c.access),
  refresh: (c) => refreshTokens(http, 'tiktok', creds, c.refresh),
  start: (c) => initUpload(http, c.access, 1000, direct),
};

function metaDriver(p: 'instagram' | 'facebook', publish: Driver['publish'], start: Driver['start']): Driver {
  return {
    async connect() {
      const user = await exchangeCode(http, p, { creds, code: codeFor(p), redirectUri: cb(p) });
      const { list } = await metaDestinations(http, user.accessToken, p);
      assert.equal(list.length, 1);
      return { access: list[0].pageToken, refresh: user.accessToken, externalId: list[0].externalId, pageId: list[0].pageId };
    },
    publish,
    apiCall: (c) => metaDestinations(http, c.access, p),
    refresh: (c) => refreshMeta(http, creds, c.refresh, c.pageId ?? ''),
    start,
  };
}

const reelIn = { videoUrl: 'https://r2.test/v.mp4', caption: 'hi', shareToFeed: true };
const instagram = metaDriver('instagram', async (c) => {
  assert.equal((await igPublishingLimit(http, c.access, c.externalId)).total, 50);
  const ctr = await igCreateContainer(http, c.access, c.externalId, reelIn);
  assert.deepEqual(await igContainerStatus(http, c.access, ctr), { state: 'ready' });
  const media = await igPublish(http, c.access, c.externalId, ctr);
  assert.deepEqual(await igContainerStatus(http, c.access, ctr), { state: 'published' });
  return (await igPermalink(http, c.access, media)) ?? '';
}, (c) => igCreateContainer(http, c.access, c.externalId, reelIn));

const fbIn = { fileUrl: 'https://r2.test/v.mp4', title: 'T', description: 'D' };
const facebook = metaDriver('facebook', async (c) => {
  const reel = await fbReel(http, c.access, c.externalId, { fileUrl: fbIn.fileUrl, description: 'D', aiGenerated: true });
  assert.equal((await fbVideoStatus(http, c.access, reel)).state, 'published');
  const vid = await fbVideoFromUrl(http, c.access, c.externalId, fbIn);
  const st = await fbVideoStatus(http, c.access, vid);
  assert.equal(st.state, 'published');
  return st.state === 'published' ? st.url ?? '' : '';
}, (c) => fbVideoFromUrl(http, c.access, c.externalId, fbIn));

const linkedin: Driver = {
  async connect() {
    const t = await exchangeCode(http, 'linkedin', { creds: liCreds, code: codeFor('linkedin'), redirectUri: cb('linkedin') });
    const prof = await linkedinProfile(http, t.accessToken, { version: LI_VERSION, orgPosting: false });
    return { access: t.accessToken, refresh: t.refreshToken ?? '', externalId: prof.externalId };
  },
  async publish(c) {
    const size = 9_000_000;
    const up = await initializeVideo(http, c.access, LI_VERSION, personUrn(c.externalId), size);
    assert.equal(up.parts.length, 3);
    const etags = await uploadVideoParts(http, c.access, up, read);
    await finalizeVideo(http, c.access, LI_VERSION, up, etags);
    assert.deepEqual(await videoStatus(http, c.access, LI_VERSION, up.video), { state: 'available' });
    return linkedinPostUrl(await createPost(http, c.access, LI_VERSION, { author: personUrn(c.externalId), commentary: 'hi #stub', video: up.video, title: 'T' }));
  },
  apiCall: (c) => linkedinProfile(http, c.access, { version: LI_VERSION, orgPosting: false }),
  refresh: (c) => refreshTokens(http, 'linkedin', liCreds, c.refresh),
  start: (c) => initializeVideo(http, c.access, LI_VERSION, personUrn(c.externalId), 1000),
};

const x: Driver = {
  async connect() {
    const t = await exchangeCode(http, 'x', { creds, code: codeFor('x'), redirectUri: cb('x'), verifier: 'v' });
    return { access: t.accessToken, refresh: t.refreshToken ?? '', externalId: (await xProfile(http, t.accessToken)).externalId };
  },
  async publish(c) {
    const size = 5_000_000;
    const id = await initMedia(http, c.access, size, 'video/mp4');
    await appendMedia(http, c.access, id, size, read);
    assert.equal((await finalizeMedia(http, c.access, id)).state, 'processing');
    assert.deepEqual(await mediaStatus(http, c.access, id), { state: 'ready' });
    return xPostUrl(`@${STUB_X.username}`, await createTweet(http, c.access, { text: 'hi', mediaId: id, madeWithAi: true }));
  },
  apiCall: (c) => xProfile(http, c.access),
  refresh: (c) => refreshTokens(http, 'x', creds, c.refresh),
  start: (c) => initMedia(http, c.access, 1000, 'video/mp4'),
};

const DRIVERS: Record<PublishPlatform, Driver> = { youtube, tiktok, instagram, facebook, linkedin, x };
const LINKS: Record<PublishPlatform, RegExp> = {
  youtube: /^https:\/\/youtu\.be\/stub\d{7}$/, tiktok: /^https:\/\/www\.tiktok\.com\/@stubtiktok\/video\/\d+$/,
  instagram: /^https:\/\/www\.instagram\.com\/reel\/Stub\d+\/$/, facebook: /^https:\/\/www\.facebook\.com\/100000000000001\/videos\/\d+\/$/,
  linkedin: /^https:\/\/www\.linkedin\.com\/feed\/update\/urn:li:share:\d+\/$/, x: /^https:\/\/x\.com\/stubx\/status\/\d+$/,
};
const IDS: Record<PublishPlatform, string> = {
  youtube: STUB_YOUTUBE.id, tiktok: STUB_TIKTOK.openId, instagram: STUB_META.igId, facebook: STUB_META.pageId, linkedin: STUB_LINKEDIN.sub, x: STUB_X.id,
};

/** Dead-token fault: API call and refresh kinds, then a reconnect clears it. */
async function authFaultRun(p: PublishPlatform, fault: 'expired' | 'revoked'): Promise<{ api: string; refresh: string }> {
  const d = DRIVERS[p];
  const c = await d.connect();
  setStubFault(p, fault);
  const api = await kindOf(() => d.apiCall(c));
  const refresh = await kindOf(() => d.refresh(c));
  const again = await d.connect();
  assert.equal(stubFaults()[p].fault, 'none', `${p}: a code exchange clears ${fault}`);
  assert.equal(await kindOf(() => d.apiCall(again)), 'ok');
  return { api, refresh };
}

async function startFaultRun(p: PublishPlatform): Promise<{ transient: string[]; policy: string[] }> {
  const d = DRIVERS[p];
  const c = await d.connect();
  setStubFault(p, 'transient', { count: 2 });
  const transient = [await kindOf(() => d.start(c)), await kindOf(() => d.start(c)), await kindOf(() => d.start(c))];
  assert.equal(stubFaults()[p].fault, 'none');
  setStubFault(p, 'policy');
  const policy = [await kindOf(() => d.start(c)), await kindOf(() => d.start(c))];
  setStubFault(p, 'none');
  return { transient, policy };
}

async function platformChecks(): Promise<string[]> {
  const lines: string[] = [];
  for (const p of PUBLISH_PLATFORMS) {
    await check(`${p}: code, profile, publish, same account on reconnect`, async () => {
      const c = await DRIVERS[p].connect();
      assert.equal(c.externalId, IDS[p]);
      assert.match(await DRIVERS[p].publish(c), LINKS[p]);
      assert.equal((await DRIVERS[p].connect()).externalId, c.externalId);
    });
    let line = `${p}:`;
    await check(`${p}: expired and revoked`, async () => {
      for (const fault of ['expired', 'revoked'] as const) {
        const r = await authFaultRun(p, fault);
        line += ` ${fault} api=${r.api} refresh=${r.refresh};`;
        const isMeta = p === 'instagram' || p === 'facebook';
        assert.equal(r.api, isMeta && fault === 'revoked' ? 'reconnect' : 'auth', `${p} ${fault} api`);
        assert.equal(r.refresh, 'reconnect', `${p} ${fault} refresh`);
      }
    });
    await check(`${p}: transient twice then ok; policy is fatal`, async () => {
      const r = await startFaultRun(p);
      line += ` transient=${r.transient.join(',')}; policy=${r.policy.join(',')}`;
      assert.deepEqual(r.transient, ['transient', 'transient', 'ok']);
      assert.deepEqual(r.policy, ['fatal', 'fatal']);
    });
    lines.push(line);
  }
  return lines;
}

async function extraChecks(): Promise<void> {
  await check('authorize redirect: path, encoding, refusals', () => {
    const to = stubAuthorizeRedirect('youtube', { state: 'a b&c=d', redirect_uri: 'http://localhost:4000/api/social/oauth/youtube/callback?x=1' });
    const u = new URL(to ?? '');
    assert.equal(u.searchParams.get('state'), 'a b&c=d');
    assert.equal(u.searchParams.get('x'), '1');
    assert.match(u.searchParams.get('code') ?? '', /^stub-code-youtube-[0-9a-f]{24}$/);
    assert.equal(stubAuthorizeRedirect('youtube', { state: 's' }), null);
    assert.equal(stubAuthorizeRedirect('youtube', { redirect_uri: 'https://api.test/api/social/oauth/tiktok/callback' }), null);
    assert.equal(stubAuthorizeRedirect('x', { redirect_uri: 'javascript:alert(1)//api/social/oauth/x/callback' }), null);
  });

  await check('a code works once', async () => {
    const code = codeFor('youtube');
    await exchangeCode(http, 'youtube', { creds, code, redirectUri: cb('youtube'), verifier: 'v' });
    assert.equal(await kindOf(() => exchangeCode(http, 'youtube', { creds, code, redirectUri: cb('youtube'), verifier: 'v' })), 'reconnect');
  });

  await check('refreshExpiresInSec: TikTok and LinkedIn report the short refresh lifetime once', async () => {
    const now = Date.UTC(2026, 11, 6);
    setStubFault('tiktok', 'none', { refreshExpiresInSec: 600 });
    const c = await exchangeCode(http, 'tiktok', { creds, code: codeFor('tiktok'), redirectUri: cb('tiktok'), now });
    assert.equal(c.refreshExpiresAt?.getTime(), now + 600_000);
    const t = await refreshTokens(http, 'tiktok', creds, c.refreshToken ?? '', now);
    assert.ok(t.refreshExpiresAt && t.refreshExpiresAt.getTime() > now + 300 * 86_400_000, 'only the next issue is short');
    setStubFault('linkedin', 'none', { refreshExpiresInSec: 900 });
    const li = await exchangeCode(http, 'linkedin', { creds: liCreds, code: codeFor('linkedin'), redirectUri: cb('linkedin'), now });
    assert.equal(li.refreshExpiresAt?.getTime(), now + 900_000);
  });

  await check('X rotates the refresh token; revoke kills a token', async () => {
    const c = await x.connect();
    const t = await refreshTokens(http, 'x', creds, c.refresh);
    assert.notEqual(t.refreshToken, c.refresh);
    assert.equal(await kindOf(() => refreshTokens(http, 'x', creds, c.refresh)), 'reconnect');
    const y = await youtube.connect();
    assert.equal(await revokeToken(http, 'youtube', creds, y.access), true);
    assert.equal(await kindOf(() => youtubeChannel(http, y.access)), 'auth');
  });

  await check('youtube comments: reply, own-reply lookup, a deleted comment is gone (not an upload session)', async () => {
    const y = await youtube.connect();
    const sent = await youtubeComments.reply(http, y.access, 'e2ebulk-c0', 'Thank you!');
    assert.ok(sent.remoteId);
    assert.deepEqual(stubCommentReplies('e2ebulk-c0').map((r) => [r.text, r.authorChannelId]), [['Thank you!', STUB_YOUTUBE.id]]);
    assert.equal(await youtubeComments.findOwnReply(http, y.access, 'e2ebulk-c0', STUB_YOUTUBE.id, 'Thank you!'), sent.remoteId);
    assert.equal(await youtubeComments.findOwnReply(http, y.access, 'e2ebulk-c0', STUB_YOUTUBE.id, 'Other words'), null);
    assert.equal((await youtubeComments.list(http, y.access, { ownerId: STUB_YOUTUBE.id })).comments.length, 0);
    await youtubeComments.hide(http, y.access, 'e2ebulk-c0');
    await assert.rejects(youtubeComments.reply(http, y.access, 'gone-1', 'Hi'), (e: SocialError) => e.kind === 'fatal' && e.message === 'That comment is gone on YouTube.');
    await assert.rejects(youtubeComments.findOwnReply(http, y.access, 'gone-1', STUB_YOUTUBE.id, 'Hi'), (e: SocialError) => e.kind === 'fatal' && /gone on YouTube/.test(e.message));
  });

  await check('anything else is a 404 JSON answer', async () => {
    const res = await http('https://example.test/nothing');
    assert.equal(res.status, 404);
    assert.ok((await res.json() as { error?: unknown }).error);
  });
}

/** Real-world replies the current mapping classifies surprisingly (printed, not asserted). */
function mappingNotes(): string[] {
  const headers = new Headers();
  return [
    `x 403 "You are not permitted to perform this action." -> ${xFailure({ status: 403, headers }, { title: 'Forbidden', detail: 'You are not permitted to perform this action.' }).kind}`,
    `x refresh 400 invalid_request "Value passed for the token was invalid." -> ${lxTokenFailure(400, { error: 'invalid_request', error_description: 'Value passed for the token was invalid.' }).kind}`,
    `tiktok 403 spam_risk_too_many_posts -> ${tiktokFailure(403, { error: { code: 'spam_risk_too_many_posts' } }).kind}`,
  ];
}

async function main(): Promise<void> {
  resetStub();
  const lines = await platformChecks();
  await extraChecks();
  resetStub();
  process.stdout.write(`${lines.join('\n')}\nmapping notes:\n  ${mappingNotes().join('\n  ')}\n`);
  done();
}

main().catch((error: unknown) => { process.stderr.write(`${(error as Error).stack ?? String(error)}\n`); process.exit(1); });
