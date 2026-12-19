#!/usr/bin/env node
// Resumable (multipart) upload throughput with generated files, through the same
// API the Library's upload tray uses: initiate, part link, PUT to storage, record
// the part, finalize.
//
//   TARGET=https://api.staging.example.net LOAD_TEST_BUCKET=cue-staging-load \
//   LOAD_VERIFY=outbox LOAD_OUTBOX_DIR=/mnt/outbox LOAD_UPLOADS=20 LOAD_FILE_MB=64 node scripts/load/uploads.mjs
//
// Storage safety: the API decides the bucket, so this script reads every
// presigned part link and stops (aborting the upload) unless the link names
// LOAD_TEST_BUCKET. Without LOAD_TEST_BUCKET it refuses to start.
//
// The generated files are random bytes. Finalize reads each file by content and
// refuses it (expected 415/422), and the API deletes the stored object at once,
// so nothing is left in the bucket. LOAD_MEDIA_FILE uploads a real file instead
// (it becomes a recording, removed with the account at the end).
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Api, field, str } from './lib/http.mjs';
import { inBucket } from './lib/guard.mjs';
import { allPassed, print, printErr, verdictsFor, writeReport } from './lib/report.mjs';
import { intEnv, now, outDir, pool, requireTarget, runId, strEnv } from './lib/runner.mjs';
import { mbPerSec, summarizeAll } from './lib/stats.mjs';
import { deleteUsers, makeShow, makeUsers } from './lib/users.mjs';

/** @typedef {import('./lib/stats.mjs').Sample} Sample */
/** @typedef {import('./lib/users.mjs').LoadUser} LoadUser */

const SCRIPT = 'uploads';
const target = requireTarget(SCRIPT);
const BUCKET = strEnv('LOAD_TEST_BUCKET');
if (!BUCKET) {
  printErr(`${SCRIPT}: refused. Set LOAD_TEST_BUCKET to the staging test bucket's name; part links naming any other bucket stop the run.`);
  process.exit(2);
}
const PART = 8 * 1024 * 1024;
const settings = {
  users: intEnv('LOAD_USERS', 2, { min: 1, max: 10 }),
  uploads: intEnv('LOAD_UPLOADS', 10, { min: 1, max: 1000 }),
  concurrency: intEnv('LOAD_CONCURRENCY', 5, { min: 1, max: 100 }),
  partConcurrency: intEnv('LOAD_PART_CONCURRENCY', 4, { min: 1, max: 16 }),
  fileMb: intEnv('LOAD_FILE_MB', 64, { min: 1, max: 4096 }),
  mediaFile: strEnv('LOAD_MEDIA_FILE'),
};

/** Starting assumptions: each part stored within 2 s at p95 (8 MiB), under 1% failed parts. */
const TARGETS = [
  { label: 'upload.part-put', p95Ms: 2000, maxErrorRate: 0.01 },
  { label: 'upload.part-url', p95Ms: 300, maxErrorRate: 0.01 },
  { label: 'upload.initiate', p95Ms: 500, maxErrorRate: 0.01 },
];

/** The bytes to send: the real file, or random bytes of LOAD_FILE_MB. */
function fileBytes() {
  if (settings.mediaFile) return new Uint8Array(fs.readFileSync(settings.mediaFile));
  return new Uint8Array(crypto.randomBytes(settings.fileMb * 1024 * 1024));
}

/**
 * Sends one part: link, PUT, record.
 * @param {Api} api
 * @param {LoadUser} u
 * @param {string} uploadId
 * @param {Uint8Array} bytes
 * @param {number} n 1-based part number
 * @returns {Promise<Sample[]>}
 */
async function sendPart(api, u, uploadId, bytes, n) {
  const link = await api.timed('upload.part-url', 'POST', `/api/uploads/multipart/${uploadId}/part-url`, { token: u.token, json: { partNumber: n } });
  const url = str(field(link.answer?.body, 'url'));
  if (!url) return [link.sample];
  if (!inBucket(url, BUCKET)) throw new Error(`Part link is not in LOAD_TEST_BUCKET (${new URL(url).host}); stopping.`);
  const chunk = bytes.subarray((n - 1) * PART, Math.min(bytes.length, n * PART));
  const put = await api.timed('upload.part-put', 'PUT', url, { bytes: chunk, raw: true });
  const etag = put.answer?.headers.get('etag') ?? '';
  const rec = await api.timed('upload.part-record', 'POST', `/api/uploads/multipart/${uploadId}/parts`, { token: u.token, json: { partNumber: n, ETag: etag, size: chunk.length } });
  return [link.sample, put.sample, rec.sample];
}

/**
 * One whole upload. Returns its samples and its own throughput.
 * @param {Api} api
 * @param {LoadUser} u
 * @param {string} showId
 * @param {Uint8Array} bytes
 * @param {number} i
 */
async function uploadOne(api, u, showId, bytes, i) {
  const t0 = now();
  const parts = Math.max(1, Math.ceil(bytes.length / PART));
  const name = settings.mediaFile ? path.basename(settings.mediaFile) : `load-${i}.mp4`;
  const init = await api.timed('upload.initiate', 'POST', '/api/uploads/multipart', {
    token: u.token, json: { projectId: showId, fileName: name, fileSize: bytes.length, fileType: 'video', mimeType: 'video/mp4', totalParts: parts, partSize: PART },
  });
  /** @type {Sample[]} */
  const samples = [init.sample];
  const uploadId = str(field(init.answer?.body, 'uploadId'));
  if (!uploadId) return { samples, mbps: 0 };
  try {
    const sent = await pool(Array.from({ length: parts }, (_, k) => k + 1), settings.partConcurrency, (n) => sendPart(api, u, uploadId, bytes, n));
    samples.push(...sent.flat());
  } catch (error) {
    await api.call('DELETE', `/api/uploads/multipart/${uploadId}`, { token: u.token }).catch(() => undefined);
    throw error;
  }
  const storedMs = now() - t0;
  // Random bytes are refused by content at finalize (and deleted by the API); that refusal is the expected answer.
  const okStatus = settings.mediaFile ? [200] : [200, 400, 415, 422];
  const fin = await api.timed('upload.finalize', 'POST', `/api/uploads/multipart/${uploadId}/finalize`, { token: u.token, json: {}, okStatus });
  samples.push(fin.sample);
  return { samples, mbps: mbPerSec(bytes.length, storedMs) };
}

async function main() {
  const api = new Api(target, { connections: settings.concurrency * settings.partConcurrency * 2, insecureTls: strEnv('LOAD_INSECURE_TLS') === '1', timeoutMs: 120_000 });
  const run = runId();
  const startedAt = new Date().toISOString();
  /** @type {Sample[]} */
  const setup = [];
  /** @type {LoadUser[]} */
  let users = [];
  try {
    users = await makeUsers(api, run, settings.users, setup);
    if (!users.length) throw new Error('No account could sign in; see setup steps.');
    const shows = await pool(users, 2, (u) => makeShow(api, u, `Load ${run}`, setup));
    const bytes = fileBytes();
    print(`${SCRIPT}: ${settings.uploads} uploads of ${Math.round(bytes.length / 1e6)} MB, ${settings.concurrency} at a time`);
    const t0 = now();
    const results = await pool(Array.from({ length: settings.uploads }, (_, i) => i), settings.concurrency,
      (i) => uploadOne(api, users[i % users.length], shows[i % shows.length], bytes, i));
    const elapsedMs = now() - t0;
    const samples = results.flatMap((r) => r.samples);
    const steps = [...summarizeAll(setup, 0), ...summarizeAll(samples, elapsedMs / 1000)];
    const verdicts = verdictsFor(steps, TARGETS);
    const perUpload = results.map((r) => r.mbps).sort((a, b) => a - b);
    const extra = {
      totalMB: Math.round((bytes.length * settings.uploads) / 1e6),
      aggregateMBps: mbPerSec(bytes.length * settings.uploads, elapsedMs),
      perUploadMBps: { min: perUpload[0], median: perUpload[Math.floor(perUpload.length / 2)], max: perUpload[perUpload.length - 1] },
    };
    const cleanup = await deleteUsers(api, users);
    const notes = [
      settings.mediaFile ? 'Real file uploaded: each becomes a recording (removed with the account).' : 'Random bytes: finalize refuses them by content and the API deletes the stored object (expected 4xx on upload.finalize).',
      `Cleanup: ${cleanup.deleted} accounts deleted, ${cleanup.failed} failed.`,
    ];
    writeReport({ script: SCRIPT, target: target.href, startedAt, durationSec: Math.round(elapsedMs / 1000), settings: { ...settings, bucket: BUCKET }, steps, targets: TARGETS, verdicts, notes, extra }, outDir());
    process.exitCode = allPassed(verdicts) ? 0 : 1;
  } catch (error) {
    const cleanup = await deleteUsers(api, users);
    printErr(`${SCRIPT}: ${error instanceof Error ? error.message : String(error)} (cleanup: ${cleanup.deleted} deleted, ${cleanup.failed} failed)`);
    process.exitCode = 1;
  } finally {
    await api.close();
  }
}

await main();
