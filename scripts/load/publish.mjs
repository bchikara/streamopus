#!/usr/bin/env node
// Publishing burst: LOAD_POSTS scheduled posts all due at the same minute,
// published to the fake platforms (the API and worker run with SOCIAL_STUB).
// Measures how long the last one takes after the due time, worker throughput,
// the queue backlog, retries, and that nothing is lost or posted twice.
//
//   TARGET=http://127.0.0.1:18571 LOAD_ALLOW_LOCAL=1 LOAD_SPOOF_IPS=1 LOAD_VERIFY=mongo \
//   LOAD_MONGO_URI=mongodb://127.0.0.1:27017/cue-load LOAD_REDIS_URL=redis://127.0.0.1:16571 \
//   LOAD_TEST_BUCKET=cue-load LOAD_S3_ENDPOINT=http://127.0.0.1:19571 LOAD_S3_KEY=minioadmin LOAD_S3_SECRET=minioadmin \
//   LOAD_MEDIA_FILE=e2e/fixtures/short-clip.mp4 LOAD_POSTS=1000 LOAD_ACCOUNTS=5 node scripts/load/publish.mjs
//
// Each account is a load user with the fake YouTube channel connected through
// the stub's sign-in page and one finished export (the media file put in the
// test bucket, the export row written to the test database). LOAD_FAULT=transient:N
// asks the stub to fail the next N upload starts (only reaches the process that
// publishes when the API runs the jobs too, PROCESS_ROLE=all). Posts are made
// through POST /api/social/posts; its limit (postScheduleLimiter, 300 an hour per
// person) is reported, then cleared between batches with LOAD_RESET_LIMITS_REDIS.
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { Api, arr, field, str } from './lib/http.mjs';
import { checkAddress } from './lib/guard.mjs';
import { clearRateLimits } from './lib/limits.mjs';
import { closeQueues, openQueues, watchBacklog } from './lib/queues.mjs';
import { allPassed, print, printErr, verdictsFor, writeReport } from './lib/report.mjs';
import { KIT_DIR, intEnv, now, outDir, pool, requireTarget, runId, sleep, strEnv } from './lib/runner.mjs';
import { openSeedDb } from './lib/seed.mjs';
import { summarizeAll } from './lib/stats.mjs';
import { deleteUsers, makeShow, makeUsers } from './lib/users.mjs';

/** @typedef {import('./lib/stats.mjs').Sample} Sample */
/** @typedef {import('./lib/users.mjs').LoadUser} LoadUser */
/** @typedef {{ user: LoadUser, accountId: string, exportId: string }} Seat */

const SCRIPT = 'publish';
const target = requireTarget(SCRIPT);
const BUCKET = strEnv('LOAD_TEST_BUCKET');
const MEDIA = strEnv('LOAD_MEDIA_FILE');
if (!BUCKET || !MEDIA || !fs.existsSync(MEDIA)) {
  printErr(`${SCRIPT}: refused. Needs LOAD_TEST_BUCKET, LOAD_S3_ENDPOINT/KEY/SECRET and LOAD_MEDIA_FILE (a short real video).`);
  process.exit(2);
}
const settings = {
  posts: intEnv('LOAD_POSTS', 1000, { min: 1, max: 20_000 }),
  accounts: intEnv('LOAD_ACCOUNTS', 5, { min: 1, max: 50 }),
  leadSec: intEnv('LOAD_LEAD_SEC', 90, { min: 10 }),
  timeoutSec: intEnv('LOAD_JOB_TIMEOUT_SEC', 900, { min: 30 }),
  fault: strEnv('LOAD_FAULT'),
};
const OPEN = ['scheduled', 'waiting', 'uploading', 'processing'];

/** Starting assumptions: every post out within 5 minutes of its time, none lost or doubled. */
const TARGETS = [
  { label: 'post.lag', p95Ms: 300_000, maxErrorRate: 0 },
  { label: 'post.create', p95Ms: 1000, maxErrorRate: 0 },
];

/** Puts the media file in the test bucket once; returns its key and size. */
async function putMedia() {
  const endpoint = strEnv('LOAD_S3_ENDPOINT');
  const ok = checkAddress(endpoint, process.env, { name: 'LOAD_S3_ENDPOINT' });
  if (!ok.ok) throw new Error(ok.reason);
  const req = createRequire(path.join(KIT_DIR, '..', '..', 'backend', 'package.json'));
  /** @type {{ S3Client: new (o: object) => { send(c: unknown): Promise<unknown> }, PutObjectCommand: new (o: object) => unknown }} */
  const s3sdk = req('@aws-sdk/client-s3');
  const s3 = new s3sdk.S3Client({ region: 'auto', endpoint, forcePathStyle: true, credentials: { accessKeyId: strEnv('LOAD_S3_KEY'), secretAccessKey: strEnv('LOAD_S3_SECRET') } });
  const body = fs.readFileSync(MEDIA);
  const key = `load/${runId()}/cut.mp4`;
  await s3.send(new s3sdk.PutObjectCommand({ Bucket: BUCKET, Key: key, Body: body, ContentType: 'video/mp4' }));
  return { key, size: body.length };
}

/**
 * Connects the fake YouTube channel for one user: connect -> stub sign-in page -> Cue's callback (with the bind cookie).
 * @param {Api} api
 * @param {LoadUser} u
 */
async function connectStub(api, u) {
  const c = await api.call('POST', '/api/social/accounts/youtube/connect', { token: u.token, ip: u.ip, json: { purpose: 'publish' } });
  const cookie = (c.headers.get('set-cookie') ?? '').split(';')[0];
  let next = str(field(c.body, 'url'));
  for (let hop = 0; hop < 3 && next && !next.includes('/dashboard/'); hop++) {
    const r = await api.call('GET', next, { token: u.token, ip: u.ip, headers: cookie ? { cookie } : {}, raw: true });
    next = r.headers.get('location') ?? '';
  }
  const accs = await api.call('GET', '/api/social/accounts', { token: u.token, ip: u.ip });
  const yt = arr(field(accs.body, 'accounts')).find((a) => field(a, 'platform') === 'youtube');
  return str(field(yt, 'id'));
}

/**
 * Accounts with a channel and a finished export each.
 * @param {Api} api
 * @param {string} run
 * @param {Sample[]} setup
 * @returns {Promise<{ users: LoadUser[], seats: Seat[] }>}
 */
async function prepare(api, run, setup) {
  const users = await makeUsers(api, run, settings.accounts, setup);
  const media = await putMedia();
  const { client, db, ObjectId } = await openSeedDb();
  try {
    const seats = await pool(users, 4, async (u) => {
      const showId = await makeShow(api, u, `Load publish ${run}`, setup);
      const accountId = await connectStub(api, u);
      if (!showId || !accountId) return null;
      const rid = new ObjectId();
      const eid = new ObjectId();
      const at = new Date();
      await db.collection('recordings').insertMany([{ _id: rid, projectId: new ObjectId(showId), userId: new ObjectId(u.userId), name: 'Load cut', duration: 3, status: 'ready', deletedAt: null, createdAt: at, updatedAt: at }]);
      await db.collection('exports').insertMany([{ _id: eid, projectId: new ObjectId(showId), recordingId: rid, editId: new ObjectId(), userId: new ObjectId(u.userId), name: 'Load cut', format: 'mp4', kind: 'video', status: 'ready', resolution: '1920x1080', durationSec: 3, doc: { format: '16:9', clips: [] }, files: [{ name: 'cut.mp4', key: media.key, sizeBytes: media.size, contentType: 'video/mp4' }], readyAt: at, createdAt: at, updatedAt: at }]);
      return { user: u, accountId, exportId: eid.toHexString() };
    });
    return { users, seats: /** @type {Seat[]} */ (seats.filter(Boolean)) };
  } finally {
    await client.close();
  }
}

/**
 * Makes every post, due at the same moment, spread over the accounts. A 429 is counted, the counters cleared, and the post made again.
 * @param {Api} api
 * @param {Seat[]} seats
 * @param {Date} due
 * @param {string} run
 */
async function makePosts(api, seats, due, run) {
  /** @type {Sample[]} */
  const samples = [];
  let limited = 0;
  await pool(Array.from({ length: settings.posts }, (_, i) => i), 16, async (i) => {
    const s = seats[i % seats.length];
    const body = { source: { kind: 'export', id: s.exportId }, when: 'at', scheduledAt: due.toISOString(), requestKey: `lt${run}${i}`.slice(0, 64), targets: [{ accountId: s.accountId, youtube: { title: `Load post ${i}`, description: '', madeForKids: false, privacy: 'private', tags: [], categoryId: '22' } }] };
    for (let tries = 0; tries < 3; tries++) {
      const r = await api.timed('post.create', 'POST', '/api/social/posts', { token: s.user.token, ip: s.user.ip, json: body });
      if (r.sample.status === 429) { limited++; await clearRateLimits(); continue; }
      samples.push(r.sample);
      return;
    }
  });
  return { samples, limited };
}

/**
 * Waits until no post of the run is still on its way (or the timeout), then reads every post.
 * @param {import('./lib/seed.mjs').SeedDb} db
 * @param {unknown[]} userIds
 */
async function waitAll(db, userIds) {
  const end = now() + settings.timeoutSec * 1000;
  const posts = db.collection('socialposts');
  while (now() < end) {
    const open = await posts.countDocuments({ userId: { $in: userIds }, status: { $in: OPEN } });
    if (open === 0) break;
    await sleep(2000);
  }
  return posts.find({ userId: { $in: userIds } }, { projection: { status: 1, attempts: 1, scheduledAt: 1, publishedAt: 1, platformPostId: 1, error: 1 } }).toArray();
}

/**
 * What happened to every post: lag after its time, how many tries, and anything lost or doubled.
 * @param {Array<Record<string, unknown>>} rows
 * @param {number} expected
 */
function judgePosts(rows, expected) {
  /** @type {Sample[]} */
  const lag = [];
  /** @type {Record<string, number>} */
  const statuses = {};
  /** @type {Record<string, number>} */
  const attempts = {};
  const ids = new Map();
  for (const r of rows) {
    const st = String(r.status);
    statuses[st] = (statuses[st] ?? 0) + 1;
    attempts[String(r.attempts)] = (attempts[String(r.attempts)] ?? 0) + 1;
    const at = r.scheduledAt instanceof Date ? r.scheduledAt.getTime() : 0;
    const pub = r.publishedAt instanceof Date ? r.publishedAt.getTime() : 0;
    const ok = st === 'published' && pub > 0;
    lag.push({ label: 'post.lag', ok, status: st, ms: ok ? pub - at : 0 });
    if (r.platformPostId) ids.set(String(r.platformPostId), (ids.get(String(r.platformPostId)) ?? 0) + 1);
  }
  const shared = [...ids.values()].filter((n) => n > 1).length;
  const firstPub = Math.min(...rows.map((r) => (r.publishedAt instanceof Date ? r.publishedAt.getTime() : Infinity)));
  const lastPub = Math.max(...rows.map((r) => (r.publishedAt instanceof Date ? r.publishedAt.getTime() : 0)));
  const published = statuses.published ?? 0;
  return { lag, statuses, attempts, lost: expected - rows.length + OPEN.reduce((n, s) => n + (statuses[s] ?? 0), 0), shared, throughput: lastPub > firstPub ? Math.round((published / ((lastPub - firstPub) / 1000)) * 10) / 10 : null };
}

async function main() {
  const api = new Api(target, { connections: 64, insecureTls: strEnv('LOAD_INSECURE_TLS') === '1' });
  const run = runId();
  const startedAt = new Date().toISOString();
  const t0 = now();
  /** @type {Sample[]} */
  const setup = [];
  /** @type {LoadUser[]} */
  let users = [];
  const queues = strEnv('LOAD_REDIS_URL') ? openQueues(strEnv('LOAD_REDIS_URL'), ['social-publish']) : new Map();
  try {
    const prep = await prepare(api, run, setup);
    users = prep.users;
    if (!prep.seats.length) throw new Error('No account could connect the fake channel (is SOCIAL_STUB on?).');
    if (settings.fault) {
      const [fault, count] = settings.fault.split(':');
      await api.call('POST', '/api/social/stub/fault', { token: users[0].token, ip: users[0].ip, json: { platform: 'youtube', fault, count: Number(count) || 2 } });
    }
    const due = new Date(Date.now() + settings.leadSec * 1000);
    print(`${SCRIPT}: ${prep.seats.length} accounts; making ${settings.posts} posts due at ${due.toISOString()}`);
    const made = await makePosts(api, prep.seats, due, run);
    print(`${SCRIPT}: ${made.samples.filter((s) => s.ok).length} posts made (${made.limited} answered 429 first); waiting for them to go out`);
    const backlog = watchBacklog(queues, 2000);
    const { client, db, ObjectId } = await openSeedDb();
    const rows = await waitAll(db, users.map((u) => new ObjectId(u.userId))).finally(() => client.close());
    const peak = await backlog.stop();
    const verdict = judgePosts(rows, made.samples.filter((s) => s.ok).length);
    const windowSec = Math.round((now() - t0) / 1000);
    const steps = [...summarizeAll(setup, 0), ...summarizeAll(made.samples, 0), ...summarizeAll(verdict.lag, windowSec)];
    const verdicts = verdictsFor(steps, TARGETS);
    if (verdict.lost > 0) verdicts.push({ label: 'post.lost', pass: false, reasons: [`${verdict.lost} posts never went out`] });
    if (verdict.shared > 0) verdicts.push({ label: 'post.doubled', pass: false, reasons: [`${verdict.shared} platform posts shared by two Cue posts`] });
    const cleanup = await deleteUsers(api, users);
    const notes = [
      `Statuses ${JSON.stringify(verdict.statuses)}; tries per post ${JSON.stringify(verdict.attempts)} (more than one try without a fault would be a double upload).`,
      `Throughput from the first to the last published post: ${verdict.throughput ?? '-'} posts/s. Queue backlog peak: ${JSON.stringify(peak)}.`,
      `POST /api/social/posts answered 429 ${made.limited} times (postScheduleLimiter, 300 an hour per person) before the counters were cleared.`,
      `Cleanup: ${cleanup.deleted} accounts deleted with their posts, ${cleanup.failed} failed.`,
    ];
    writeReport({ script: SCRIPT, target: target.href, startedAt, durationSec: windowSec, settings, steps, targets: TARGETS, verdicts, notes, extra: { ...verdict, lag: undefined, backlogPeak: peak } }, outDir());
    process.exitCode = allPassed(verdicts) ? 0 : 1;
  } catch (error) {
    const cleanup = await deleteUsers(api, users);
    printErr(`${SCRIPT}: ${error instanceof Error ? error.message : String(error)} (cleanup: ${cleanup.deleted} deleted, ${cleanup.failed} failed)`);
    process.exitCode = 1;
  } finally {
    await closeQueues(queues);
    await api.close();
  }
}

await main();
