// Standalone check for posting to TikTok, with stubbed fetch (no network).
//
//   run (from backend/):  npx tsx src/services/social/__checks__/tiktok-publish.check.ts
//
// Asserts the Content Posting flow: creator info read into privacy choices
// and switches; chunk sizes as TikTok wants them (one chunk up to 64 MB,
// else 10 MB chunks with the remainder in the last); the inbox (draft) init
// and the direct-post init with post_info; chunked PUTs with Content-Range
// (206 then 201); status fetch mapped to processing, inbox, published and
// failed in plain words; TikTok errors sorted (auth, rate limit, unaudited).

import assert from 'node:assert/strict';
import { chunkPlan, chunkRanges, creatorInfo, initUpload, publishStatus, tiktokFailure, tiktokProfile, uploadChunks, TT_API } from '../tiktokApi';
import { SocialError } from '../types';
import { check, done, stubHttp } from './stub';

const MB = 1024 * 1024;
const ok = (data: unknown) => ({ status: 200, json: { data, error: { code: 'ok', message: '' } } });

async function main(): Promise<void> {
  await check('creator info', async () => {
    const s = stubHttp([ok({ creator_nickname: 'Sam', creator_username: 'samtalks', creator_avatar_url: 'https://p/a.jpg', privacy_level_options: ['PUBLIC_TO_EVERYONE', 'SELF_ONLY'], comment_disabled: false, duet_disabled: true, stitch_disabled: false, max_video_post_duration_sec: 600 })]);
    const info = await creatorInfo(s.http, 'tok');
    assert.equal(s.sent[0].url, `${TT_API}/post/publish/creator_info/query/`);
    assert.equal(s.sent[0].method, 'POST');
    assert.equal(s.sent[0].headers.authorization, 'Bearer tok');
    assert.deepEqual(info.privacyOptions, ['PUBLIC_TO_EVERYONE', 'SELF_ONLY']);
    assert.equal(info.duetDisabled, true);
    assert.equal(info.maxDurationSec, 600);
    assert.equal(info.username, 'samtalks');
  });

  await check('profile', async () => {
    const s = stubHttp([{ status: 200, json: { data: { user: { open_id: 'oid-1', display_name: 'Sam', avatar_url: 'https://p/a.jpg' } }, error: { code: 'ok' } } }]);
    const p = await tiktokProfile(s.http, 'tok');
    assert.equal(p.externalId, 'oid-1');
    assert.ok(s.sent[0].url.startsWith(`${TT_API}/user/info/?fields=`));
  });

  await check('chunk plan', () => {
    assert.deepEqual(chunkPlan(3 * MB), { chunkSize: 3 * MB, count: 1 });
    assert.deepEqual(chunkPlan(64 * MB), { chunkSize: 64 * MB, count: 1 });
    assert.deepEqual(chunkPlan(105 * MB), { chunkSize: 10 * MB, count: 10 });
    const r = chunkRanges(105 * MB);
    assert.equal(r.length, 10);
    assert.deepEqual(r[0], [0, 10 * MB - 1]);
    assert.deepEqual(r[9], [90 * MB, 105 * MB - 1], 'the last chunk takes the remainder');
  });

  await check('inbox draft init: source only', async () => {
    const s = stubHttp([ok({ publish_id: 'v_inbox~1', upload_url: 'https://open-upload.tiktokapis.com/video/?upload_id=1' })]);
    const r = await initUpload(s.http, 'tok', 3 * MB, null);
    assert.equal(s.sent[0].url, `${TT_API}/post/publish/inbox/video/init/`);
    const body = JSON.parse(s.sent[0].body) as { source_info: Record<string, unknown>; post_info?: unknown };
    assert.deepEqual(body.source_info, { source: 'FILE_UPLOAD', video_size: 3 * MB, chunk_size: 3 * MB, total_chunk_count: 1 });
    assert.equal(body.post_info, undefined);
    assert.equal(r.publishId, 'v_inbox~1');
  });

  await check('direct post init: post_info with privacy and switches', async () => {
    const s = stubHttp([ok({ publish_id: 'v_pub~2', upload_url: 'https://up/2' })]);
    await initUpload(s.http, 'tok', 105 * MB, { caption: 'New episode #podcast', privacy: 'SELF_ONLY', disableComment: false, disableDuet: true, disableStitch: false });
    assert.equal(s.sent[0].url, `${TT_API}/post/publish/video/init/`);
    const body = JSON.parse(s.sent[0].body) as { post_info: Record<string, unknown>; source_info: Record<string, unknown> };
    // Direct Post requires both brand switches: sent off for an ordinary post.
    assert.deepEqual(body.post_info, { title: 'New episode #podcast', privacy_level: 'SELF_ONLY', disable_comment: false, disable_duet: true, disable_stitch: false, brand_content_toggle: false, brand_organic_toggle: false });
    assert.equal(body.source_info.total_chunk_count, 10);
  });

  await check('direct post init: a sponsored post is branded content, never when Only me', async () => {
    const s = stubHttp([ok({ publish_id: 'v_pub~3', upload_url: 'https://up/3' }), ok({ publish_id: 'v_pub~4', upload_url: 'https://up/4' })]);
    const base = { caption: '#ad Paid partnership with Acme', disableComment: false, disableDuet: false, disableStitch: false, paidPartnership: true };
    await initUpload(s.http, 'tok', MB, { ...base, privacy: 'PUBLIC_TO_EVERYONE' });
    await initUpload(s.http, 'tok', MB, { ...base, privacy: 'SELF_ONLY' });
    const info = (i: number) => (JSON.parse(s.sent[i].body) as { post_info: Record<string, unknown> }).post_info;
    assert.equal(info(0).brand_content_toggle, true);
    assert.equal(info(0).brand_organic_toggle, false);
    assert.equal(info(1).brand_content_toggle, false);
  });

  await check('chunked upload with Content-Range', async () => {
    const size = 25 * MB + 5;
    const ranges = chunkRanges(size);
    const s = stubHttp([...ranges.slice(0, -1).map(() => ({ status: 206 })), { status: 201 }]);
    const sent: number[] = [];
    await uploadChunks(s.http, 'https://up/3', size, 'video/mp4', async (a, b) => Buffer.alloc(b - a + 1), (n) => { sent.push(n); });
    // 25 MB is under 64 MB: one chunk.
    assert.equal(s.sent.length, 1);
    assert.equal(s.sent[0].headers['content-range'], `bytes 0-${size - 1}/${size}`);
    assert.equal(s.sent[0].method, 'PUT');
    assert.deepEqual(sent, [size]);
    const big = 70 * MB;
    const s2 = stubHttp([...chunkRanges(big).slice(0, -1).map(() => ({ status: 206 })), { status: 201 }]);
    await uploadChunks(s2.http, 'https://up/4', big, 'video/mp4', async (a, b) => Buffer.alloc(b - a + 1));
    assert.deepEqual(s2.sent.map((r) => r.headers['content-range']), chunkRanges(big).map(([a, b]) => `bytes ${a}-${b}/${big}`));
    assert.equal(s2.sent[s2.sent.length - 1]?.bytes, 70 * MB - 60 * MB);
  });

  await check('status fetch', async () => {
    const st = async (data: unknown) => publishStatus(stubHttp([ok(data)]).http, 'tok', 'p1');
    assert.deepEqual(await st({ status: 'PROCESSING_UPLOAD' }), { state: 'processing' });
    assert.deepEqual(await st({ status: 'SEND_TO_USER_INBOX' }), { state: 'inbox' });
    assert.deepEqual(await st({ status: 'PUBLISH_COMPLETE', publicaly_available_post_id: [7311] }), { state: 'published', postId: '7311' });
    const f = await st({ status: 'FAILED', fail_reason: 'duration_check_failed' });
    assert.equal(f.state, 'failed');
    assert.match(f.state === 'failed' ? f.message : '', /longer than this account may post/);
  });

  await check('TikTok errors', async () => {
    assert.equal(tiktokFailure(401, { error: { code: 'access_token_invalid' } }).kind, 'auth');
    assert.equal(tiktokFailure(429, { error: { code: 'rate_limit_exceeded' } }).kind, 'transient');
    const un = tiktokFailure(403, { error: { code: 'unaudited_client_can_only_post_to_private_accounts' } });
    assert.equal(un.kind, 'fatal');
    assert.match(un.message, /drafts/);
    const s = stubHttp([{ status: 200, json: { data: {}, error: { code: 'spam_risk_too_many_posts', message: 'x' } } }]);
    await assert.rejects(initUpload(s.http, 'tok', MB, null), (e: unknown) => e instanceof SocialError && /posted too much/.test(e.message) && e.kind === 'quota');
  });

  done();
}

main().catch((error: unknown) => { process.stderr.write(`${(error as Error).stack ?? String(error)}\n`); process.exit(1); });
