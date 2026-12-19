import type { QueueSpec } from '../monitoring/specs';
import type { CounterStat, WorkerBeat, WorkerSpec } from '../monitoring/signals';

/**
 * Turns raw readings into the /health/ready report. Pure (checked by
 * __checks__/health-aggregate.check.ts).
 *
 * Only hard dependencies decide `ok` (and the 503): the database, Redis and
 * storage. Without them nothing works, so the load balancer should stop
 * sending traffic. Everything else (LiveKit, the AI services, backups,
 * queues, timed workers) is reported with its own state and alerted on, but
 * never marks the instance down: a transcription outage must not pull every
 * server out of rotation.
 */

export type DepState = 'ok' | 'error';
export type QueueState = 'ok' | 'backlog' | 'failing' | 'unknown' | 'not-loaded';
export type WorkerState = 'ok' | 'stale' | 'error' | 'idle' | 'not-started';

export interface QueueReading {
  name: string;
  counts: { waiting: number; active: number; delayed: number; failed: number; paused?: number } | null;
  /** When the oldest job ready to run became ready (ms), null when nothing waits. */
  oldestReadyAt: number | null;
}

export interface QueueReport {
  label: string; feature: string; state: QueueState;
  waiting?: number; active?: number; delayed?: number; failedTotal?: number;
  oldestWaitingSec?: number | null; failed15m: number; maxWaitMin: number;
}

export interface WorkerReport { label: string; state: WorkerState; lastRunAgoSec?: number; lastError?: string; load?: Record<string, number> }

export interface ReadyReport {
  ok: boolean;
  status: 'ok' | 'degraded' | 'down';
  hard: Record<string, DepState>;
  soft: Record<string, DepState>;
  queues: Record<string, QueueReport>;
  workers: Record<string, WorkerReport>;
  signals: Record<string, CounterStat>;
}

export function queueReport(spec: QueueSpec, r: QueueReading | undefined, failed15m: number, now: number): QueueReport {
  const base = { label: spec.label, feature: spec.feature, failed15m, maxWaitMin: spec.maxWaitMin };
  if (!r) return { ...base, state: 'not-loaded' };
  if (!r.counts) return { ...base, state: 'unknown' };
  const oldestWaitingSec = r.oldestReadyAt === null ? null : Math.max(0, Math.round((now - r.oldestReadyAt) / 1000));
  const backlog = oldestWaitingSec !== null && oldestWaitingSec > spec.maxWaitMin * 60;
  const failing = failed15m >= spec.maxFailed15m;
  const state: QueueState = failing ? 'failing' : backlog ? 'backlog' : 'ok';
  const { waiting, active, delayed, failed, paused = 0 } = r.counts;
  return { ...base, state, waiting: waiting + paused, active, delayed, failedTotal: failed, oldestWaitingSec };
}

export function workerReport(spec: WorkerSpec, beat: WorkerBeat, now: number): WorkerReport {
  const lastRunAgoSec = beat.lastRunAt === undefined ? undefined : Math.round((now - beat.lastRunAt) / 1000);
  const base = { label: spec.label, lastRunAgoSec, ...(beat.load ? { load: beat.load } : {}) };
  if (beat.idle) return { ...base, state: 'idle' };
  if (beat.lastRunAt === undefined) return { ...base, state: spec.everyMs === 0 ? 'idle' : 'not-started' };
  // The last run failed and nothing has succeeded since.
  if (beat.lastErrorAt !== undefined && (beat.lastOkAt === undefined || beat.lastErrorAt > beat.lastOkAt)) {
    return { ...base, state: 'error', lastError: beat.lastError };
  }
  if (spec.everyMs > 0 && now - beat.lastRunAt > spec.everyMs * 3) return { ...base, state: 'stale' };
  return { ...base, state: 'ok' };
}

export function aggregate(input: {
  hard: Record<string, DepState>;
  soft: Record<string, DepState>;
  queueSpecs: Record<string, QueueSpec>;
  queues: QueueReading[];
  workers: Array<{ name: string; spec: WorkerSpec; beat: WorkerBeat }>;
  signals: Record<string, CounterStat>;
  now: number;
}): ReadyReport {
  const queues: Record<string, QueueReport> = {};
  for (const [name, spec] of Object.entries(input.queueSpecs)) {
    const failed15m = input.signals[`queue-failed:${name}`]?.last15m ?? 0;
    queues[name] = queueReport(spec, input.queues.find((q) => q.name === name), failed15m, input.now);
  }
  const workers: Record<string, WorkerReport> = {};
  for (const w of input.workers) workers[w.name] = workerReport(w.spec, w.beat, input.now);
  const ok = Object.values(input.hard).every((s) => s === 'ok');
  const softBad = Object.values(input.soft).some((s) => s !== 'ok');
  const queuesBad = Object.values(queues).some((q) => q.state === 'backlog' || q.state === 'failing');
  const workersBad = Object.values(workers).some((w) => w.state === 'stale' || w.state === 'error');
  const status = !ok ? 'down' : softBad || queuesBad || workersBad ? 'degraded' : 'ok';
  return { ok, status, hard: input.hard, soft: input.soft, queues, workers, signals: input.signals };
}
