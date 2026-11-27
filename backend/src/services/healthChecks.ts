import axios from 'axios';
import mongoose from 'mongoose';
import { Redis } from 'ioredis';
import { env } from '../config/env';
import { storageReachable } from './r2Service';
import { livekitConfig } from './livekitServer';
import { lastBackupCheckOk } from './backup';
import { aggregate, type DepState, type QueueReading, type ReadyReport } from './health/aggregate';
import { registeredQueues } from './monitoring/jobs';
import { counters, workerBeats } from './monitoring/signals';
import { QUEUE_SPECS } from './monitoring/specs';

/**
 * What the app depends on, checked in parallel with short time limits, plus
 * every queue and timed worker (services/monitoring/specs.ts). The rules for
 * what fails readiness live in ./health/aggregate.ts: only the database,
 * Redis and storage (hard); LiveKit, the transcription / translation / TTS
 * services and backups are soft; queues report backlog and the age of the
 * oldest waiting job; workers report when they last ran.
 */

const within = <T>(p: Promise<T>, ms: number) => Promise.race([p, new Promise<never>((_, no) => setTimeout(() => no(new Error('timeout')), ms))]);

async function withRedis<T>(fn: (r: Redis) => Promise<T>): Promise<T> {
  const r = new Redis({ host: env.REDIS_HOST, port: env.REDIS_PORT, connectTimeout: 1500, lazyConnect: true, maxRetriesPerRequest: 0 });
  try { await r.connect(); return await fn(r); } finally { r.disconnect(); }
}

const redisOk = () => withRedis(async (r) => (await r.ping()) === 'PONG');
/** The weekly restore check passed within the last 8 days (reported only when backups are on). */
const backupsOk = () => withRedis((r) => lastBackupCheckOk(r));

async function livekitOk(): Promise<boolean> {
  const { RoomServiceClient } = await import('livekit-server-sdk');
  const { host, apiKey, apiSecret } = livekitConfig();
  await new RoomServiceClient(host, apiKey, apiSecret).listRooms();
  return true;
}

const httpOk = async (url: string) => (await axios.get(url, { timeout: 2000 })).status < 500;

const run = async (fn: () => Promise<boolean>): Promise<DepState> => {
  try { return (await within(fn(), 2500)) ? 'ok' : 'error'; } catch { return 'error'; }
};

/** Counts and the oldest ready job of one queue. Bull keeps the oldest waiting job at the list's tail (getWaiting(0, 0)). */
async function readQueue(name: string): Promise<QueueReading> {
  const q = registeredQueues().get(name);
  if (!q) return { name, counts: null, oldestReadyAt: null };
  try {
    const [counts, oldest] = await within(Promise.all([q.getJobCounts(), q.getWaiting(0, 0)]), 2000);
    const ready = oldest.filter(Boolean).map((j) => j.timestamp + (Number(j.opts?.delay) || 0));
    const paused = (counts as { paused?: number }).paused ?? 0;
    return { name, counts: { ...counts, paused }, oldestReadyAt: ready.length ? Math.min(...ready) : null };
  } catch {
    return { name, counts: null, oldestReadyAt: null };
  }
}

async function dependencies(): Promise<{ hard: Record<string, DepState>; soft: Record<string, DepState> }> {
  const [mongodb, redis, storage, livekit, transcription, translation, tts] = await Promise.all([
    run(async () => mongoose.connection.readyState === 1),
    run(redisOk),
    run(storageReachable),
    run(livekitOk),
    run(() => httpOk(`${env.TRANSCRIPTION_API_URL.replace(/\/$/, '')}/health`)),
    run(() => httpOk(env.TRANSLATION_HEALTH_URL)),
    run(() => httpOk(`${env.TTS_SERVICE_URL.replace(/\/$/, '')}/health`)),
  ]);
  const backups: Record<string, DepState> = env.BACKUP_ENABLED ? { backups: await run(backupsOk) } : {};
  return { hard: { mongodb, redis, storage }, soft: { livekit, transcription, translation, tts, ...backups } };
}

/** GET /health/ready (and /health): 503 only when a hard dependency is down. */
export async function readinessReport(): Promise<ReadyReport> {
  const [deps, queues] = await Promise.all([
    dependencies(),
    Promise.all([...registeredQueues().keys()].map(readQueue)),
  ]);
  return aggregate({ ...deps, queueSpecs: QUEUE_SPECS, queues, workers: workerBeats(), signals: counters(), now: Date.now() });
}

/** GET /health/live: the process answers; no outside calls. Workers are shown from memory. */
export function livenessReport(): { ok: true; uptimeSec: number; workers: Record<string, string> } {
  const report = aggregate({ hard: {}, soft: {}, queueSpecs: {}, queues: [], workers: workerBeats(), signals: {}, now: Date.now() });
  const workers: Record<string, string> = {};
  for (const [name, w] of Object.entries(report.workers)) workers[name] = w.state;
  return { ok: true, uptimeSec: Math.round(process.uptime()), workers };
}
