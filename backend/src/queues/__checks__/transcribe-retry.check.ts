/**
 * A transcription attempt that times out is tried again with its audio (queues/transcriptionQueue.ts,
 * services/transcriptionAudio.ts, services/tempOwners.ts).
 *
 *   run:  npx tsx src/queues/__checks__/transcribe-retry.check.ts
 *   needs: local mongod (a database of its own, utils/__checks__/checkDb), Redis (REDIS_HOST/REDIS_PORT;
 *          use a throwaway redis-server: the check runs the transcription worker), R2 or MinIO (R2_* in
 *          the environment or .env), ffmpeg. About a minute: Bull's own backoff (10 s, 20 s) is waited out.
 *
 * Before 2026-12-11 the job carried a file downloaded when it was queued; the hourly temp sweep removed it
 * between a timed-out attempt and its retry, and every retry failed with "no such file" (reproduced here:
 * the first case failed that way). A stub transcription service hangs on chosen requests, so an attempt runs
 * into TRANSCRIBE_TIMEOUT_MS and Bull tries again.
 *   1. An hour passes between the attempts (the job's folder aged) and the sweeps run: the delayed job's
 *      folder is kept, the retry reuses it and finishes, and the folder is gone afterwards.
 *   2. The job's folder disappears between the attempts (another worker, a wiped temp folder): the retry
 *      fetches the audio from storage again and finishes.
 *   3. Every attempt times out: the take reads 'error' only after the last one, the folder is kept until
 *      then and removed after it.
 *   4. Sweeps: a folder of no pending job, idle an hour, is removed; one written just now is kept (another
 *      stack on this machine may be using it); a file a pending job names is kept.
 */
import dotenv from 'dotenv';
dotenv.config();
process.env.TRANSCRIBE_PROVIDER = 'local';
process.env.TRANSCRIBE_TIMEOUT_MS = '1500';
import { execFileSync } from 'child_process';
import fs from 'fs';
import http from 'http';
import os from 'os';
import path from 'path';
import mongoose from 'mongoose';
import { closeCheckDb, openCheckDb } from '../../utils/__checks__/checkDb';

let pass = 0;
let fail = 0;
function ok(name: string, cond: boolean, detail?: unknown): void {
  if (cond) { pass++; process.stdout.write(`  PASS ${name}\n`); }
  else { fail++; process.stdout.write(`  FAIL ${name}${detail !== undefined ? ` — ${JSON.stringify(detail)}` : ''}\n`); }
}

interface Seen { path: string; existed: boolean }
/** `hang`: how many of the next requests never answer. */
const stub = { hang: 0, seen: [] as Seen[], held: [] as http.ServerResponse[] };

function startStub(): Promise<http.Server> {
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c: Buffer) => { body += c.toString(); });
    req.on('end', () => {
      const asked = (JSON.parse(body || '{}') as { audio_path?: string }).audio_path ?? '';
      const existed = fs.existsSync(asked);
      stub.seen.push({ path: asked, existed });
      if (stub.hang > 0) { stub.hang--; stub.held.push(res); return; }
      res.writeHead(existed ? 200 : 404, { 'content-type': 'application/json' });
      res.end(JSON.stringify(existed
        ? { success: true, transcript: { language: 'en', duration: 4, words: [{ start: 0.2, end: 0.6, text: 'hello' }, { start: 0.7, end: 1.1, text: 'again' }] } }
        : { success: false, error: 'Audio file not found' }));
    });
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server)));
}

const TWO_HOURS_AGO = (Date.now() - 2 * 60 * 60 * 1000) / 1000;
/** `dir` and everything in it written two hours ago, as if the attempts were that far apart. */
function age(dir: string): void {
  if (!fs.existsSync(dir)) return;
  fs.utimesSync(dir, TWO_HOURS_AGO, TWO_HOURS_AGO);
  for (const name of fs.readdirSync(dir)) {
    const at = path.join(dir, name);
    if (fs.lstatSync(at).isDirectory()) age(at);
    else fs.utimesSync(at, TWO_HOURS_AGO, TWO_HOURS_AGO);
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function until(test: () => Promise<boolean> | boolean, ms: number): Promise<boolean> {
  const end = Date.now() + ms;
  while (Date.now() < end) { if (await test()) return true; await sleep(200); }
  return false;
}

async function run(): Promise<void> {
  const server = await startStub();
  process.env.TRANSCRIPTION_API_URL = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  await openCheckDb('transcribe-retry');
  const { Project, Recording } = await import('../../models/Project');
  const { Track } = await import('../../models/Track');
  const { uploadFile } = await import('../../services/export/storage');
  const { deleteObject, R2FileManager } = await import('../../services/r2Service');
  const { startTranscription } = await import('../../services/transcriptStart');
  const { workDirOf, WORK_PREFIX } = await import('../../services/transcriptionAudio');
  const { pathsInUse, sweepJobFolders } = await import('../../services/tempOwners');
  const { transcriptionQueue } = await import('../transcriptionQueue');

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'transcribe-retry-'));
  const tag = `check-${Date.now()}`;
  const keys: string[] = [];
  const local = path.join(dir, 'voice.m4a');
  const owner = new mongoose.Types.ObjectId();
  const failedAttempts = new Map<string, number>();
  transcriptionQueue.on('failed', (job) => { failedAttempts.set(String(job.data.recordingId), job.attemptsMade); });

  const statusOf = async (id: unknown) => (await Recording.findById(id).select('transcriptStatus').lean<{ transcriptStatus?: string }>())?.transcriptStatus;
  const settled = (id: unknown, ms: number) => until(async () => ['completed', 'error'].includes((await statusOf(id)) ?? ''), ms);
  const workOf = async (id: unknown): Promise<string> => {
    const jobs = await transcriptionQueue.getJobs(['waiting', 'delayed', 'active', 'completed', 'failed']);
    const job = jobs.find((j) => j && String(j.data.recordingId) === String(id));
    return job?.data.workId ? workDirOf(job.data.workId) : '';
  };

  /** A take with one person's mic track in storage, transcription started; `hang` requests time out first. */
  async function take(name: string, hang: number) {
    stub.hang = hang;
    stub.seen = [];
    const key = `uploads/checks/${tag}/voice-${keys.length}.m4a`;
    keys.push(key);
    await uploadFile(key, local, 'audio/mp4');
    const project = await Project.create({ name: `Retry check ${tag} ${name}`, userId: owner });
    const recording = await Recording.create({ projectId: project._id, name, duration: 4 });
    await Track.create({
      recordingId: recording._id, participantId: owner, sourceType: 'mic', sourceId: 'mic-1', sourceName: 'Mic', type: 'audio', status: 'ready',
      s3Key: key, s3Bucket: 'checks', url: key, format: 'audio/mp4', codec: 'aac', bitrate: 128000, duration: 4, size: 1,
    });
    const started = await startTranscription(recording, String(owner));
    ok(`${name}: transcription starts`, started.ok, started);
    return recording._id;
  }
  const attemptFailed = (id: unknown, n: number) => until(() => (failedAttempts.get(String(id)) ?? 0) >= n, 20_000);

  try {
    execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'sine=frequency=220:duration=4', '-c:a', 'aac', local]);

    // 1. An hour between the attempts, the sweeps run.
    const a = await take('sweep between attempts', 1);
    ok('1: first attempt times out', await attemptFailed(a, 1));
    ok('1: the take reads queued, not error, while a retry is coming', (await statusOf(a)) === 'queued', await statusOf(a));
    const aWork = await workOf(a);
    ok('1: the job keeps its audio in its own folder', aWork !== '' && fs.readdirSync(aWork).some((n) => n.startsWith('audio-0')), aWork);
    age(aWork);
    await R2FileManager.cleanupOldTempFiles();
    ok('1: the sweep keeps the delayed job\'s folder', fs.existsSync(aWork));
    ok('1: the retry finishes the transcript', (await settled(a, 40_000)) && (await statusOf(a)) === 'completed', { status: await statusOf(a), seen: stub.seen });
    ok('1: the retry read the same copy', stub.seen.length === 2 && stub.seen[1].existed && stub.seen[1].path === stub.seen[0].path, stub.seen);
    ok('1: the folder is removed after the transcript', !fs.existsSync(aWork));

    // 2. The folder is gone between the attempts: fetched again from storage.
    const b = await take('folder gone', 1);
    ok('2: first attempt times out', await attemptFailed(b, 1));
    const bWork = await workOf(b);
    fs.rmSync(bWork, { recursive: true, force: true });
    ok('2: the retry fetches the audio again and finishes', (await settled(b, 40_000)) && (await statusOf(b)) === 'completed', { status: await statusOf(b), seen: stub.seen });
    ok('2: the retry read a real file', stub.seen.length === 2 && stub.seen[1].existed, stub.seen);
    ok('2: the folder is removed after the transcript', !fs.existsSync(bWork));

    // 3. Every attempt times out.
    const c = await take('every attempt times out', 3);
    ok('3: second attempt times out', await attemptFailed(c, 2));
    const cWork = await workOf(c);
    ok('3: still queued with its folder before the last attempt', (await statusOf(c)) === 'queued' && fs.existsSync(cWork), { status: await statusOf(c), cWork });
    ok('3: the last attempt fails the take', (await settled(c, 40_000)) && (await statusOf(c)) === 'error', await statusOf(c));
    ok('3: three attempts, each with its audio', stub.seen.length === 3 && stub.seen.every((s) => s.existed), stub.seen);
    ok('3: the folder is removed after the last attempt', await until(() => !fs.existsSync(cWork), 5000));

    // 4. Sweeps of job folders and of files pending jobs name.
    const orphan = path.join(os.tmpdir(), `${WORK_PREFIX}check-orphan-${process.pid}`);
    const fresh = path.join(os.tmpdir(), `${WORK_PREFIX}check-fresh-${process.pid}`);
    for (const d of [orphan, fresh]) { fs.mkdirSync(d, { recursive: true }); fs.writeFileSync(path.join(d, 'audio-0.m4a'), 'x'); }
    age(orphan);
    const inUse = await pathsInUse();
    ok('4: pending jobs can be read', inUse !== null);
    sweepJobFolders(inUse ?? new Set());
    ok('4: an idle folder of no pending job is removed', !fs.existsSync(orphan));
    ok('4: a folder written just now is kept', fs.existsSync(fresh));
    fs.rmSync(fresh, { recursive: true, force: true });

    const legacyFile = path.join(process.cwd(), 'temp', `check-legacy-${process.pid}.m4a`);
    fs.mkdirSync(path.dirname(legacyFile), { recursive: true });
    fs.copyFileSync(local, legacyFile);
    await transcriptionQueue.pause(true);
    const legacyJob = await transcriptionQueue.add({ recordingId: String(new mongoose.Types.ObjectId()), audioPath: legacyFile }, { attempts: 1 });
    age(path.join(process.cwd(), 'temp'));
    await R2FileManager.cleanupOldTempFiles();
    ok('4: an old file a waiting job names is kept', fs.existsSync(legacyFile));
    await legacyJob.remove();
    await R2FileManager.cleanupOldTempFiles();
    ok('4: once no job names it, the old file is removed', !fs.existsSync(legacyFile));
  } finally {
    for (const res of stub.held) res.destroy();
    server.close();
    for (const key of keys) await deleteObject(key).catch(() => undefined);
    fs.rmSync(dir, { recursive: true, force: true });
    await transcriptionQueue.close().catch(() => undefined);
    await closeCheckDb();
  }
}

run().then(() => {
  process.stdout.write(`\n${pass} passed, ${fail} failed\n`);
  process.exit(fail ? 1 : 0);
}, (error: Error) => {
  process.stdout.write(`check crashed: ${error.stack ?? error.message}\n`);
  process.exit(1);
});
