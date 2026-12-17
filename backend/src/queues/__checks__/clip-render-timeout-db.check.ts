/**
 * The clip render time limit against a real Bull queue (services/jobAttempt.ts,
 * queues/clipRenderQueue.ts clipRenderProcessor).
 *
 *   run:  npx tsx src/queues/__checks__/clip-render-timeout-db.check.ts
 *   needs: Mongo (its own database, utils/__checks__/checkDb.ts), redis-server
 *          (a throwaway one on a free port; else the configured Redis with a
 *          queue of its own), ffmpeg.
 *
 * The bug: Bull's `timeout` only rejected the job's promise. The first run kept
 * going in the background while Bull ran the retry, and when that leftover
 * failed later it read `job.attemptsMade` (already raised by Bull on the same
 * object), took itself for the last attempt and set the clip to 'error', while
 * the retry was running or after it had made the clip 'ready'. Cases:
 * 1. a first run hung in ffmpeg: that ffmpeg is killed at the limit (not 60 s
 *    later), the retry makes the clip, it ends 'ready';
 * 2. a first run stuck where no signal reaches (it ignores the abort) that fails
 *    only after the retry succeeded: the clip stays 'ready', no error (this is
 *    the case the old code turned into 'error');
 * 3. the same leftover finishing with files after the retry: the retry's files stay;
 * 4. both runs hang: the clip ends 'error' (timed out), not stuck 'rendering'.
 * The processor runs on a queue of this check's own with the real handler; only
 * the cutting (`make`) is replaced, so no R2 or source take is needed.
 */
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import net from 'node:net';
import { checkDbUri, closeCheckDb, openCheckDb } from '../../utils/__checks__/checkDb';

process.env.MONGODB_URI = checkDbUri('clip-render-timeout');
// The app's own clip-render worker must not run in this process: only the check's queue is processed.
process.env.PROCESS_ROLE = 'api';
process.env.JWT_SECRET ??= 'check-only-secret';
process.env.JWT_REFRESH_SECRET ??= 'check-only-refresh-secret';

import mongoose from 'mongoose';
import Queue from 'bull';
import type { IClipRender } from '../../models/Clip';
import type { MakeClipFiles } from '../clipRenderQueue';
import type { ClipRenderJob } from '../../types/jobs';

let failed = 0;
function check(ok: boolean, name: string, detail?: unknown): void {
  if (!ok) failed++;
  process.stdout.write(`  ${ok ? 'ok  ' : 'FAIL'} ${name}${detail === undefined ? '' : ` (${JSON.stringify(detail)})`}\n`);
}

const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function until(fn: () => Promise<boolean>, ms = 15_000): Promise<boolean> {
  const end = Date.now() + ms;
  while (Date.now() < end) { if (await fn()) return true; await pause(100); }
  return false;
}

async function freePort(): Promise<number> {
  return new Promise((resolve) => {
    const srv = net.createServer();
    srv.listen(0, '127.0.0.1', () => { const port = (srv.address() as net.AddressInfo).port; srv.close(() => resolve(port)); });
  });
}

async function throwawayRedis(): Promise<ChildProcess | null> {
  if (spawnSync('redis-server', ['--version']).status !== 0) return null;
  const port = await freePort();
  const child = spawn('redis-server', ['--port', String(port), '--bind', '127.0.0.1', '--save', '', '--appendonly', 'no'], { stdio: 'ignore' });
  process.env.REDIS_HOST = '127.0.0.1';
  process.env.REDIS_PORT = String(port);
  process.env.REDIS_URL = '';
  await until(async () => new Promise<boolean>((r) => { const s = net.connect(port, '127.0.0.1', () => { s.end(); r(true); }); s.on('error', () => r(false)); }), 5000);
  return child;
}

const LIMIT_MS = 1500;
const fakeRender = (key: string): IClipRender => ({
  aspect: '9:16', s3Key: key, url: `https://files.test/${key}`, size: 1, width: 1080, height: 1920,
  startSec: 1, endSec: 4, cropBias: 0.5, rendererVersion: 'check', captions: 'off',
} as IClipRender);

/** What each run of a case does, by run number (1, 2). */
type Behaviour = (run: number, onProgress: (f: number) => void) => Promise<IClipRender[]>;

interface Harness { queue: Queue.Queue<ClipRenderJob>; behaviour: { current: Behaviour } }

async function harness(): Promise<Harness> {
  const { clipRenderProcessor } = await import('../clipRenderQueue');
  const { redisOptions } = await import('../../config/redis');
  const queue = new Queue<ClipRenderJob>(`clip-render-check-${process.pid}`, { redis: redisOptions() });
  const behaviour = { current: (async () => []) as Behaviour };
  const runs = new Map<string, number>();
  const make: MakeClipFiles = async (clip, _track, _cut, _made, onProgress, started) => {
    started();
    const run = (runs.get(String(clip._id)) ?? 0) + 1;
    runs.set(String(clip._id), run);
    return { renders: await behaviour.current(run, onProgress), plan: null };
  };
  void queue.process(clipRenderProcessor(make));
  return { queue, behaviour };
}

async function newClip(): Promise<string> {
  const { Clip } = await import('../../models/Clip');
  const clip = await Clip.create({
    recordingId: new mongoose.Types.ObjectId(), projectId: new mongoose.Types.ObjectId(), userId: new mongoose.Types.ObjectId(),
    startSec: 1, endSec: 4, transcript: 't', title: 'timeout check', kind: 'audiogram',
    score: 50, signals: { paceRatio: 1, hookCount: 0, questionCount: 0, meanConfidence: 0.9, durationSec: 3 },
    status: 'rendering', detectorVersion: 'check-timeout',
  });
  return String(clip._id);
}

async function clipState(id: string): Promise<{ status?: string; error?: string; key?: string }> {
  const { Clip } = await import('../../models/Clip');
  const c = await Clip.findById(id).lean<{ status?: string; error?: string; s3Key?: string }>();
  return { status: c?.status, error: c?.error, key: c?.s3Key };
}

async function runJob(h: Harness, clipId: string): Promise<string> {
  const job = await h.queue.add({ clipId }, { attempts: 2, backoff: { type: 'fixed', delay: 300 }, timeout: LIMIT_MS });
  return job.finished().then(() => 'completed', (e: Error) => `failed: ${e.message}`);
}

/** Case 1: the first run hangs in ffmpeg (60 s at real speed); the limit kills it, the retry makes the clip. */
async function hungFfmpeg(h: Harness): Promise<void> {
  const { runFfmpeg } = await import('../../services/clipRenderService');
  const marker = `cue-check-hang-${process.pid}`;
  let killedAfterMs = -1;
  let ffmpegError = '';
  let t0 = 0;
  h.behaviour.current = async (run) => {
    if (run === 1) {
      t0 = Date.now();
      try {
        await runFfmpeg(['-hide_banner', '-loglevel', 'error', '-y', '-re', '-f', 'lavfi', '-i', 'anullsrc=r=8000', '-t', '60', '-metadata', `title=${marker}`, '-f', 'null', '-'], 60, 120_000);
      } catch (e) {
        killedAfterMs = Date.now() - t0;
        ffmpegError = (e as Error).message;
      }
      throw new Error(`late failure of the first run: ${ffmpegError}`);
    }
    return [fakeRender('retry-1')];
  };
  const id = await newClip();
  const outcome = await runJob(h, id);
  await until(async () => killedAfterMs >= 0, 5000);
  check(outcome === 'completed', '1: the job completes on its retry', outcome);
  check(killedAfterMs >= LIMIT_MS - 100 && killedAfterMs < LIMIT_MS + 3000, '1: the hung ffmpeg is stopped at the time limit', { killedAfterMs });
  check(spawnSync('pgrep', ['-f', marker]).status === 1, '1: no ffmpeg of the first run is left running');
  await pause(400);
  const s = await clipState(id);
  check(s.status === 'ready' && !s.error && s.key === 'retry-1', '1: the clip ends ready with the retry\'s file', s);
}

/** Cases 2 and 3: a first run that ignores the abort and ends only after the retry succeeded. */
async function leftoverAfterRetry(h: Harness, ending: 'fails' | 'finishes'): Promise<void> {
  let release: () => void = () => undefined;
  const gate = new Promise<void>((r) => { release = r; });
  let leftoverDone = false;
  h.behaviour.current = async (run, onProgress) => {
    if (run === 2) return [fakeRender('retry-2')];
    await gate;
    onProgress(0.5);
    leftoverDone = true;
    if (ending === 'fails') throw new Error('the first run failed after the retry');
    return [fakeRender('leftover')];
  };
  const id = await newClip();
  const outcome = await runJob(h, id);
  const n = ending === 'fails' ? 2 : 3;
  check(outcome === 'completed', `${n}: the job completes on its retry`, outcome);
  check((await clipState(id)).status === 'ready', `${n}: ready after the retry`);
  release();
  await until(async () => leftoverDone, 5000);
  await pause(500);
  const s = await clipState(id);
  check(s.status === 'ready' && !s.error && s.key === 'retry-2', `${n}: the first run ${ending} later and the clip is still the retry's, ready`, s);
}

/** Case 4: both runs hang; the last one's time limit marks the clip failed. */
async function bothHang(h: Harness): Promise<void> {
  h.behaviour.current = () => new Promise<IClipRender[]>(() => undefined);
  const id = await newClip();
  const outcome = await runJob(h, id);
  check(outcome.startsWith('failed'), '4: the job fails after its last run', outcome);
  const s = await clipState(id);
  check(s.status === 'error' && /timed out/.test(s.error ?? ''), '4: the clip ends error (timed out), not stuck rendering', s);
}

async function main(): Promise<void> {
  const redis = await throwawayRedis();
  await openCheckDb('clip-render-timeout');
  const h = await harness();
  try {
    await hungFfmpeg(h);
    await leftoverAfterRetry(h, 'fails');
    await leftoverAfterRetry(h, 'finishes');
    await bothHang(h);
  } finally {
    await h.queue.obliterate({ force: true }).catch(() => undefined);
    await h.queue.close().catch(() => undefined);
    const { clipRenderQueue } = await import('../clipRenderQueue');
    await clipRenderQueue.close().catch(() => undefined);
    await closeCheckDb();
    redis?.kill();
  }
}

main()
  .catch((e: Error) => { failed++; process.stdout.write(`  FAIL threw: ${e.stack ?? e.message}\n`); })
  .finally(() => {
    process.stdout.write(failed ? `\n${failed} FAILED\n` : '\nALL PASS\n');
    process.exit(failed ? 1 : 0);
  });
