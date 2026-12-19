#!/usr/bin/env node
// Background work under load: K synthetic takes go through take assembly,
// transcription and clip render, started through the same API the app uses.
//
//   TARGET=https://api.staging.example.net LOAD_TEST_BUCKET=cue-staging-load LOAD_MEDIA_FILE=./talk-60s.webm \
//   LOAD_VERIFY=outbox LOAD_OUTBOX_DIR=/mnt/outbox LOAD_TAKES=20 LOAD_CONCURRENCY=10 \
//   LOAD_REDIS_URL=redis://redis.staging.internal:6379 LOAD_WORKER_PIDS=1234,1235 node scripts/load/jobs.mjs
//
// A "synthetic take" is LOAD_MEDIA_FILE (a short real recording with speech,
// one 8 MiB part or less) uploaded as segment 0 of a studio take's camera stream,
// then completed like the studio does. Each job is timed end to end from the API
// (start to ready). With LOAD_REDIS_URL the queue's own records add queue wait
// and processing time per job (read-only). With LOAD_WORKER_PIDS (run on the
// worker host) worker CPU and memory are sampled with `ps`.
// Clip render needs clips: detection is started and the first clip found is
// rendered; with no clips found (short or silent media) that step is skipped.
import fs from 'node:fs';
import path from 'node:path';
import { Api, arr, field, str } from './lib/http.mjs';
import { inBucket } from './lib/guard.mjs';
import { closeQueues, jobTimings, openQueues, watchBacklog, watchCpu } from './lib/queues.mjs';
import { allPassed, print, printErr, verdictsFor, writeReport } from './lib/report.mjs';
import { intEnv, now, outDir, pool, requireTarget, runId, sleep, strEnv } from './lib/runner.mjs';
import { summarizeAll } from './lib/stats.mjs';
import { deleteUsers, makeSession, makeShow, makeUsers } from './lib/users.mjs';

/** @typedef {import('./lib/stats.mjs').Sample} Sample */
/** @typedef {import('./lib/users.mjs').LoadUser} LoadUser */
/** @typedef {{ user: LoadUser, showId: string, sessionId: string }} Home */
/** @typedef {{ clientId: string, recordingId: string, clipId: string }} Ids */

const SCRIPT = 'jobs';
const target = requireTarget(SCRIPT);
const BUCKET = strEnv('LOAD_TEST_BUCKET');
const MEDIA = strEnv('LOAD_MEDIA_FILE');
if (!BUCKET || !MEDIA || !fs.existsSync(MEDIA)) {
  printErr(`${SCRIPT}: refused. Needs LOAD_TEST_BUCKET (staging test bucket) and LOAD_MEDIA_FILE (a short real recording with speech, at most 8 MiB).`);
  process.exit(2);
}
const settings = {
  takes: intEnv('LOAD_TAKES', 10, { min: 1, max: 500 }),
  concurrency: intEnv('LOAD_CONCURRENCY', 5, { min: 1, max: 100 }),
  timeoutSec: intEnv('LOAD_JOB_TIMEOUT_SEC', 900, { min: 30 }),
  clips: strEnv('LOAD_CLIPS', '1') === '1',
};
const POLL_MS = 2000;

/** Starting assumptions, per minute of media: assembly ready in 60 s, transcript in 120 s, a clip in 90 s at p95. */
const TARGETS = [
  { label: 'job.take-assembly', p95Ms: 60_000, maxErrorRate: 0.02 },
  { label: 'job.transcription', p95Ms: 120_000, maxErrorRate: 0.02 },
  { label: 'job.clip-render', p95Ms: 90_000, maxErrorRate: 0.05 },
  { label: 'queue.take-assembly.wait', p95Ms: 10_000 },
  { label: 'queue.transcription.wait', p95Ms: 30_000 },
];

/**
 * Polls `read` until it returns 'done' or 'failed', or the timeout passes. Times the whole wait.
 * @param {string} label
 * @param {() => Promise<'done' | 'failed' | 'waiting'>} read
 * @returns {Promise<Sample>}
 */
async function waitFor(label, read) {
  const t0 = now();
  const end = t0 + settings.timeoutSec * 1000;
  while (now() < end) {
    const state = await read().catch(() => /** @type {const} */ ('waiting'));
    if (state !== 'waiting') return { label, ok: state === 'done', status: state, ms: now() - t0 };
    await sleep(POLL_MS);
  }
  return { label, ok: false, status: 'timeout', ms: now() - t0 };
}

/**
 * Uploads the media as segment 0 of a take's camera stream (one part).
 * @param {Api} api
 * @param {Home} h
 * @param {string} clientId
 * @param {Uint8Array} bytes
 * @param {Sample[]} out
 */
async function uploadSegment(api, h, clientId, bytes, out) {
  const t = h.user.token;
  const init = await api.timed('take.initiate', 'POST', '/api/uploads/multipart', { token: t, json: {
    projectId: h.showId, sessionId: h.sessionId, recordingClientId: clientId, streamType: 'camera', segmentIndex: 0, segmentStartMs: 0,
    fileName: path.basename(MEDIA), fileSize: 0, fileType: 'video', mimeType: MEDIA.endsWith('.webm') ? 'video/webm' : 'video/mp4', totalParts: 1,
  } });
  out.push(init.sample);
  const uploadId = str(field(init.answer?.body, 'uploadId'));
  if (!uploadId) throw new Error(`initiate ${init.sample.status}`);
  const link = await api.call('POST', `/api/uploads/multipart/${uploadId}/part-url`, { token: t, json: { partNumber: 1 } });
  const url = str(field(link.body, 'url'));
  if (!inBucket(url, BUCKET)) {
    await api.call('DELETE', `/api/uploads/multipart/${uploadId}`, { token: t }).catch(() => undefined);
    throw new Error('Part link is not in LOAD_TEST_BUCKET; stopping.');
  }
  const put = await api.timed('take.part-put', 'PUT', url, { bytes, raw: true });
  out.push(put.sample);
  await api.call('POST', `/api/uploads/multipart/${uploadId}/parts`, { token: t, json: { partNumber: 1, ETag: put.answer?.headers.get('etag') ?? '', size: bytes.length } });
  const fin = await api.timed('take.finalize', 'POST', `/api/uploads/multipart/${uploadId}/finalize`, { token: t, json: { totalParts: 1 } });
  out.push(fin.sample);
}

/**
 * Completes the take and waits for assembly. Returns the recording id.
 * @param {Api} api
 * @param {Home} h
 * @param {string} clientId
 * @param {Sample[]} out
 */
async function assemble(api, h, clientId, out) {
  const done = await api.timed('take.complete', 'POST', `/api/recordings/takes/${clientId}/complete`, { token: h.user.token, json: { streams: { camera: 1 }, name: 'Load take', startedAt: Date.now() } });
  out.push(done.sample);
  let recordingId = '';
  out.push(await waitFor('job.take-assembly', async () => {
    const s = await api.call('GET', `/api/recordings/takes/${clientId}/status`, { token: h.user.token });
    recordingId = str(field(s.body, 'recordingId')) || recordingId;
    const st = str(field(s.body, 'status'));
    return st === 'ready' ? 'done' : st === 'error' ? 'failed' : 'waiting';
  }));
  return recordingId;
}

/**
 * Starts the transcript (it may already be running) and waits for it.
 * @param {Api} api
 * @param {Home} h
 * @param {string} recordingId
 * @param {Sample[]} out
 */
async function transcribe(api, h, recordingId, out) {
  const start = await api.timed('transcript.start', 'POST', `/api/recordings/${recordingId}/transcript`, { token: h.user.token, json: {}, okStatus: [200, 202, 409] });
  out.push(start.sample);
  out.push(await waitFor('job.transcription', async () => {
    const s = await api.call('GET', `/api/recordings/${recordingId}/transcript`, { token: h.user.token });
    const st = str(field(s.body, 'status'));
    return st === 'ready' ? 'done' : st === 'error' || st === 'failed' ? 'failed' : 'waiting';
  }));
}

/**
 * Detects clips, renders the first one, and waits for the file. Returns the clip id ('' when none).
 * @param {Api} api
 * @param {Home} h
 * @param {string} recordingId
 * @param {Sample[]} out
 */
async function renderClip(api, h, recordingId, out) {
  const t = h.user.token;
  out.push((await api.timed('clips.detect', 'POST', '/api/clips/detect', { token: t, json: { recordingId } })).sample);
  let clipId = '';
  const found = await waitFor('clips.found', async () => {
    const list = await api.call('GET', `/api/clips?recordingId=${recordingId}`, { token: t });
    clipId = str(field(arr(field(list.body, 'clips'))[0], '_id'));
    return clipId ? 'done' : 'waiting';
  });
  if (!clipId) { out.push({ ...found, status: 'no-clips', ok: true }); return ''; }
  out.push(found);
  out.push((await api.timed('clips.render', 'POST', `/api/clips/${clipId}/render`, { token: t, json: {} })).sample);
  out.push(await waitFor('job.clip-render', async () => {
    const c = await api.call('GET', `/api/clips/${clipId}`, { token: t });
    const st = str(field(c.body, 'clip', 'status')) || str(field(c.body, 'status'));
    return st === 'ready' ? 'done' : st === 'error' ? 'failed' : 'waiting';
  }));
  return clipId;
}

/**
 * One synthetic take through the whole chain.
 * @param {Api} api
 * @param {Home} h
 * @param {Uint8Array} bytes
 * @param {string} run
 * @param {number} i
 * @returns {Promise<{ samples: Sample[], ids: Ids }>}
 */
async function oneTake(api, h, bytes, run, i) {
  /** @type {Sample[]} */
  const samples = [];
  const ids = { clientId: `load-${run}-${i}`, recordingId: '', clipId: '' };
  try {
    await uploadSegment(api, h, ids.clientId, bytes, samples);
    ids.recordingId = await assemble(api, h, ids.clientId, samples);
    if (ids.recordingId) await transcribe(api, h, ids.recordingId, samples);
    if (ids.recordingId && settings.clips) ids.clipId = await renderClip(api, h, ids.recordingId, samples);
  } catch (error) {
    samples.push({ label: 'take.chain', ok: false, status: String(error instanceof Error ? error.message : error).slice(0, 40), ms: 0 });
    if (String(error).includes('LOAD_TEST_BUCKET')) throw error;
  }
  return { samples, ids };
}

/**
 * Queue wait and processing samples for this run's jobs (needs LOAD_REDIS_URL).
 * @param {Map<string, import('bull').Queue>} queues
 * @param {Ids[]} ids
 * @returns {Promise<Sample[]>}
 */
async function queueSamples(queues, ids) {
  const clientIds = new Set(ids.map((x) => x.clientId));
  const recIds = new Set(ids.map((x) => x.recordingId).filter(Boolean));
  const clipIds = new Set(ids.map((x) => x.clipId).filter(Boolean));
  /** @type {Array<[string, (d: Record<string, unknown>) => boolean]>} */
  const rules = [
    ['take-assembly', (d) => clientIds.has(str(d.recordingClientId))],
    ['transcription', (d) => recIds.has(str(d.recordingId))],
    ['clip-detection', (d) => recIds.has(str(d.recordingId))],
    ['clip-render', (d) => clipIds.has(str(d.clipId))],
  ];
  /** @type {Sample[]} */
  const out = [];
  for (const [name, ours] of rules) { const q = queues.get(name); if (q) out.push(...(await jobTimings(q, `queue.${name}`, ours))); }
  return out;
}

/**
 * @param {Api} api
 * @param {string} run
 * @param {Sample[]} setup
 * @returns {Promise<Home>}
 */
async function makeHome(api, run, setup) {
  const [user] = await makeUsers(api, run, 1, setup);
  if (!user) throw new Error('The account could not sign in; see setup steps.');
  const showId = await makeShow(api, user, `Load ${run}`, setup);
  return { user, showId, sessionId: await makeSession(api, user, `Load ${run}`, setup, showId) };
}

async function main() {
  const api = new Api(target, { connections: settings.concurrency * 4, insecureTls: strEnv('LOAD_INSECURE_TLS') === '1', timeoutMs: 120_000 });
  const run = runId();
  const startedAt = new Date().toISOString();
  const redisUrl = strEnv('LOAD_REDIS_URL');
  const queues = redisUrl ? openQueues(redisUrl, ['take-assembly', 'transcription', 'clip-detection', 'clip-render']) : new Map();
  const backlog = watchBacklog(queues);
  const cpu = watchCpu(strEnv('LOAD_WORKER_PIDS').split(',').map(Number).filter((n) => n > 0));
  /** @type {Sample[]} */
  const setup = [];
  /** @type {LoadUser[]} */
  const users = [];
  const t0 = now();
  try {
    const home = await makeHome(api, run, setup);
    users.push(home.user);
    const bytes = new Uint8Array(fs.readFileSync(MEDIA));
    print(`${SCRIPT}: ${settings.takes} synthetic takes, ${settings.concurrency} at a time`);
    const results = await pool(Array.from({ length: settings.takes }, (_, i) => i), settings.concurrency, (i) => oneTake(api, home, bytes, run, i));
    const samples = results.flatMap((r) => r.samples);
    samples.push(...(await queueSamples(queues, results.map((r) => r.ids))));
    const windowSec = Math.round((now() - t0) / 1000);
    const steps = [...summarizeAll(setup, 0), ...summarizeAll(samples, windowSec)];
    const verdicts = verdictsFor(steps, TARGETS.filter((t) => redisUrl || !t.label.startsWith('queue.')));
    const extra = { backlogPeak: await backlog.stop(), workerCpu: await cpu.stop() };
    const cleanup = await deleteUsers(api, users);
    const notes = [
      redisUrl ? 'Queue wait/process read from Bull job records (read-only).' : 'No LOAD_REDIS_URL: queue wait and processing time not split out; job.* are API start-to-ready times.',
      extra.workerCpu ? 'Worker CPU sampled with ps (sum over LOAD_WORKER_PIDS, 100 = one core).' : 'No LOAD_WORKER_PIDS: worker CPU not sampled; read it from the host or container metrics.',
      `Cleanup: ${cleanup.deleted} accounts deleted (with their takes, transcripts and clips), ${cleanup.failed} failed.`,
    ];
    writeReport({ script: SCRIPT, target: target.href, startedAt, durationSec: windowSec, settings: { ...settings, media: path.basename(MEDIA) }, steps, targets: TARGETS, verdicts, notes, extra }, outDir());
    process.exitCode = allPassed(verdicts) ? 0 : 1;
  } catch (error) {
    await backlog.stop();
    await cpu.stop();
    const cleanup = await deleteUsers(api, users);
    printErr(`${SCRIPT}: ${error instanceof Error ? error.message : String(error)} (cleanup: ${cleanup.deleted} deleted, ${cleanup.failed} failed)`);
    process.exitCode = 1;
  } finally {
    await closeQueues(queues);
    await api.close();
  }
}

await main();
