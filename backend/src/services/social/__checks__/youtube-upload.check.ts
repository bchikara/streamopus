// Standalone check for the YouTube upload, with stubbed fetch (no network).
//
//   run (from backend/):  npx tsx src/services/social/__checks__/youtube-upload.check.ts
//
// Asserts the resumable protocol: the init POST (details as JSON, upload
// length and type headers) and its Location; chunked PUTs in 256 KiB units
// with Content-Range; going on from what a 308's Range says YouTube holds
// (even when it kept less than was sent); resuming a saved session with
// "bytes */total"; a session that ended (404) starting over; YouTube errors
// sorted into plain words (quota, upload limit, auth, server); the insert
// body (made for kids, private with publishAt); thumbnails (403 = note);
// processing states; quota accounting per Pacific day, the reset time, and
// the queue's plan for a quota error (wait to the reset), a dropped
// connection (retry with growing waits) and a refusal (fail).

import assert from 'node:assert/strict';
import { CHUNK_UNIT, insertBody, nextFromRange, resumableUpload, type UploadDeps, type VideoMeta } from '../youtubeUpload';
import { setThumbnail, youtubeFailure, youtubeProcessing } from '../youtubeApi';
import { canAfford, memoryQuotaStore, nextReset, pacificDay, quotaView, uploadCost } from '../quota';
import { planFailure, MAX_ATTEMPTS } from '../retryPlan';
import { SocialError } from '../types';
import { check, done, stubHttp, type Reply } from './stub';

const TOTAL = 600 * 1024;
const FILE = Buffer.alloc(TOTAL, 7);
const SESSION = 'https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&upload_id=abc';
const META: VideoMeta = { title: 'Episode 12', description: 'About things', tags: ['talk'], categoryId: '22', privacy: 'private', madeForKids: false };

function deps(replies: Reply[], reads: Array<[number, number]> = []) {
  const s = stubHttp(replies);
  const d: UploadDeps = { http: s.http, token: async () => 'tok', read: async (a, b) => { reads.push([a, b]); return FILE.subarray(a, b + 1); }, chunkBytes: CHUNK_UNIT };
  return { s, d, reads };
}

const range = (n: number): Reply => ({ status: 308, headers: { range: `bytes=0-${n - 1}` } });

async function uploads(): Promise<void> {
  await check('init, chunked PUTs with Content-Range, finish', async () => {
    const saved: Array<string | null> = [];
    const { s, d } = deps([{ status: 200, headers: { location: SESSION } }, range(CHUNK_UNIT), range(2 * CHUNK_UNIT), { status: 201, json: { id: 'vid123' } }]);
    const id = await resumableUpload(d, { meta: META, total: TOTAL, contentType: 'video/mp4', saveSession: async (u) => { saved.push(u); } });
    assert.equal(id, 'vid123');
    assert.deepEqual(saved, [SESSION]);
    const init = s.sent[0];
    assert.equal(init.method, 'POST');
    assert.ok(init.url.startsWith('https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status'));
    assert.equal(init.headers['x-upload-content-length'], String(TOTAL));
    assert.equal(init.headers['x-upload-content-type'], 'video/mp4');
    assert.equal(init.headers.authorization, 'Bearer tok');
    assert.equal((JSON.parse(init.body) as { snippet: { title: string } }).snippet.title, 'Episode 12');
    assert.deepEqual(s.sent.slice(1).map((r) => [r.method, r.url, r.headers['content-range'], r.bytes]), [
      ['PUT', SESSION, `bytes 0-${CHUNK_UNIT - 1}/${TOTAL}`, CHUNK_UNIT],
      ['PUT', SESSION, `bytes ${CHUNK_UNIT}-${2 * CHUNK_UNIT - 1}/${TOTAL}`, CHUNK_UNIT],
      ['PUT', SESSION, `bytes ${2 * CHUNK_UNIT}-${TOTAL - 1}/${TOTAL}`, TOTAL - 2 * CHUNK_UNIT],
    ]);
  });

  await check('goes on from what YouTube says it holds', async () => {
    const { s, d } = deps([{ status: 200, headers: { location: SESSION } }, range(100_000), range(100_000 + CHUNK_UNIT), range(TOTAL - 10), { status: 200, json: { id: 'v2' } }]);
    assert.equal(await resumableUpload(d, { meta: META, total: TOTAL, contentType: 'video/mp4', saveSession: async () => undefined }), 'v2');
    assert.deepEqual(s.sent.slice(1).map((r) => r.headers['content-range']), [
      `bytes 0-${CHUNK_UNIT - 1}/${TOTAL}`,
      `bytes 100000-${100_000 + CHUNK_UNIT - 1}/${TOTAL}`,
      `bytes ${100_000 + CHUNK_UNIT}-${TOTAL - 1}/${TOTAL}`,
      `bytes ${TOTAL - 10}-${TOTAL - 1}/${TOTAL}`,
    ]);
  });

  await check('resume after 308: a saved session is asked, then continued', async () => {
    const reads: Array<[number, number]> = [];
    const { s, d } = deps([range(2 * CHUNK_UNIT), { status: 201, json: { id: 'v3' } }], reads);
    assert.equal(await resumableUpload(d, { meta: META, total: TOTAL, contentType: 'video/mp4', session: SESSION, saveSession: async () => assert.fail('no new session') }), 'v3');
    assert.equal(s.sent[0].headers['content-range'], `bytes */${TOTAL}`);
    assert.equal(s.sent[0].headers['content-length'], '0');
    assert.equal(s.sent[0].bytes, 0);
    assert.equal(s.sent[1].headers['content-range'], `bytes ${2 * CHUNK_UNIT}-${TOTAL - 1}/${TOTAL}`);
    assert.deepEqual(reads, [[2 * CHUNK_UNIT, TOTAL - 1]], 'only the missing bytes are read from storage');
  });

  await check('resume finds the upload already complete', async () => {
    const { s, d } = deps([{ status: 200, json: { id: 'v4' } }]);
    assert.equal(await resumableUpload(d, { meta: META, total: TOTAL, contentType: 'video/mp4', session: SESSION, saveSession: async () => undefined }), 'v4');
    assert.equal(s.sent.length, 1);
  });

  await check('an ended session (404) starts over', async () => {
    const saved: Array<string | null> = [];
    const { s, d } = deps([{ status: 404, json: {} }, { status: 200, headers: { location: `${SESSION}2` } }, range(CHUNK_UNIT), range(2 * CHUNK_UNIT), { status: 201, json: { id: 'v5' } }]);
    assert.equal(await resumableUpload(d, { meta: META, total: TOTAL, contentType: 'video/mp4', session: SESSION, saveSession: async (u) => { saved.push(u); } }), 'v5');
    assert.deepEqual(saved, [null, `${SESSION}2`]);
    assert.equal(s.sent[1].method, 'POST');
  });

  await check('a dropped connection mid-upload is retryable', async () => {
    const { d } = deps([{ status: 200, headers: { location: SESSION } }, new Error('socket hang up')]);
    await assert.rejects(resumableUpload(d, { meta: META, total: TOTAL, contentType: 'video/mp4', saveSession: async () => undefined }), (e: unknown) => e instanceof SocialError && e.kind === 'transient');
  });

  await check('Range header parsing', () => {
    assert.equal(nextFromRange('bytes=0-524287'), 524288);
    assert.equal(nextFromRange(null), 0);
  });
}

async function apiAndBody(): Promise<void> {
  await check('insert body: made for kids, private with publishAt', () => {
    const b = insertBody({ ...META, privacy: 'public', madeForKids: true, publishAt: '2026-12-01T15:00:00.000Z' }) as { status: Record<string, unknown> };
    assert.equal(b.status.privacyStatus, 'private', 'publishAt needs private until the time');
    assert.equal(b.status.publishAt, '2026-12-01T15:00:00.000Z');
    assert.equal(b.status.selfDeclaredMadeForKids, true);
    assert.equal((insertBody(META) as { status: Record<string, unknown> }).status.publishAt, undefined);
  });

  await check('YouTube errors in plain words', () => {
    const err = (status: number, reason: string) => youtubeFailure(status, { error: { code: status, message: 'm', errors: [{ reason }] } });
    assert.equal(err(403, 'quotaExceeded').kind, 'quota');
    assert.match(err(403, 'quotaExceeded').message, /midnight Pacific/);
    assert.equal(err(400, 'uploadLimitExceeded').kind, 'fatal');
    assert.match(err(400, 'uploadLimitExceeded').message, /upload limit/);
    assert.equal(err(401, 'authError').kind, 'auth');
    assert.equal(err(503, 'backendError').kind, 'transient');
    assert.equal(err(400, 'invalidTitle').message, 'YouTube did not accept the title. Keep it under 100 characters, without < or >.');
  });

  await check('thumbnail: set, or a note when the channel cannot', async () => {
    const ok = stubHttp([{ status: 200, json: { items: [] } }]);
    assert.deepEqual(await setThumbnail(ok.http, 'tok', 'v1', Buffer.from([1, 2, 3]), 'image/png'), { ok: true });
    assert.ok(ok.sent[0].url.includes('/upload/youtube/v3/thumbnails/set?videoId=v1'));
    assert.equal(ok.sent[0].headers['content-type'], 'image/png');
    const no = stubHttp([{ status: 403, json: { error: { errors: [{ reason: 'forbidden' }] } } }]);
    const r = await setThumbnail(no.http, 'tok', 'v1', Buffer.from([1]), 'image/jpeg');
    assert.equal(r.ok, false);
    assert.match(r.ok ? '' : r.note, /verified/);
  });

  await check('processing states', async () => {
    const v = (status: Record<string, string>, proc = '') => stubHttp([{ status: 200, json: { items: [{ id: 'v', status, processingDetails: { processingStatus: proc } }] } }]).http;
    assert.deepEqual(await youtubeProcessing(v({ uploadStatus: 'uploaded' }, 'processing'), 't', 'v'), { state: 'processing' });
    assert.deepEqual(await youtubeProcessing(v({ uploadStatus: 'processed', privacyStatus: 'private' }), 't', 'v'), { state: 'done', privacy: 'private' });
    const rej = await youtubeProcessing(v({ uploadStatus: 'rejected', rejectionReason: 'duplicate' }), 't', 'v');
    assert.equal(rej.state, 'failed');
    assert.match(rej.state === 'failed' ? rej.message : '', /duplicate/);
  });
}

async function quota(): Promise<void> {
  const now = Date.UTC(2026, 10, 27, 20, 30); // 12:30 in Los Angeles (PST)
  await check('Pacific day and the reset', () => {
    assert.equal(pacificDay(now), '2026-11-27');
    assert.equal(pacificDay(Date.UTC(2026, 10, 28, 7, 59)), '2026-11-27');
    assert.equal(nextReset(now).toISOString(), '2026-11-28T08:00:00.000Z');
    assert.equal(nextReset(Date.UTC(2026, 6, 4, 12)).toISOString(), '2026-07-05T07:00:00.000Z', 'summer time: UTC-7');
  });

  await check('units counted, uploads left, waits when it cannot afford one', async () => {
    const store = memoryQuotaStore();
    const cost = uploadCost(1600, true);
    assert.equal(cost, 1660);
    const v0 = await quotaView(store, 10_000, 1600, now);
    assert.equal(v0.remaining, 10_000);
    assert.equal(v0.uploadsLeft, 6);
    for (let i = 0; i < 5; i++) await store.add(pacificDay(now), cost);
    const v1 = await quotaView(store, 10_000, 1600, now);
    assert.equal(v1.used, 8300);
    assert.equal(v1.uploadsLeft, 1);
    assert.deepEqual(await canAfford(store, 10_000, cost, now), { ok: true });
    await store.add(pacificDay(now), cost);
    const no = await canAfford(store, 10_000, cost, now);
    assert.equal(no.ok, false);
    assert.equal(no.ok ? '' : no.retryAt.toISOString(), '2026-11-28T08:05:00.000Z');
    assert.equal((await quotaView(store, 10_000, 1600, Date.UTC(2026, 10, 28, 9))).used, 0, 'a new day starts at 0');
  });

  await check('quotaExceeded marks the day spent', async () => {
    const store = memoryQuotaStore();
    await store.add(pacificDay(now), 1600);
    await store.exhaust(pacificDay(now), 10_000);
    assert.equal((await quotaView(store, 10_000, 1600, now)).remaining, 0);
  });

  await check('queue plan: quota waits for the reset, drops retry with growing waits, refusals fail', () => {
    const q = Object.assign(new SocialError('quota', 'used up'), { retryAt: new Date(now + 3 * 3600_000) });
    assert.deepEqual(planFailure(q, 1, now), { action: 'wait', delayMs: 3 * 3600_000, message: 'used up' });
    const t = new SocialError('transient', 'YouTube did not answer. Cue will try again.');
    assert.equal(planFailure(t, 1, now).action, 'retry');
    assert.equal((planFailure(t, 3, now) as { delayMs: number }).delayMs, 240_000);
    const last = planFailure(t, MAX_ATTEMPTS, now);
    assert.equal(last.action, 'fail');
    assert.match(last.action === 'fail' ? last.message : '', /tried 5 times/);
    assert.equal((planFailure(new SocialError('expired', 'gone'), 1, now) as { clearSession: boolean }).clearSession, true);
    assert.deepEqual(planFailure(new SocialError('fatal', 'YouTube refused: x', 400, 'invalidVideoMetadata'), 1, now), { action: 'fail', message: 'YouTube refused: x', kind: 'policy', code: 'invalidVideoMetadata' });
    // Lost access is never retried against the platform: the post is held for a reconnect.
    assert.deepEqual(planFailure(new SocialError('reconnect', 'Reconnect it.', 400, 'invalid_grant'), 1, now), { action: 'hold', message: 'Reconnect it.', code: 'invalid_grant' });
    assert.equal(planFailure(new SocialError('auth', 'Signed out.', 401), 3, now).action, 'hold');
    assert.equal(planFailure(new SocialError('fatal', 'Not allowed.'), MAX_ATTEMPTS + 3, now).action, 'fail');
    // The test-only scale shortens the waits, never the number of tries.
    assert.equal((planFailure(t, 2, now, 0.001) as { delayMs: number }).delayMs, 120);
    assert.equal(planFailure(new Error('storage hiccup'), 1, now).action, 'retry');
  });
}

async function main(): Promise<void> {
  await uploads();
  await apiAndBody();
  await quota();
  done();
}

main().catch((error: unknown) => { process.stderr.write(`${(error as Error).stack ?? String(error)}\n`); process.exit(1); });
