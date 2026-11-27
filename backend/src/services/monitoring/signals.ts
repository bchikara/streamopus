/**
 * In-process signals for /health/ready and the alert rules in
 * docs/OPS_MONITORING.md. Two kinds, both kept in memory per server (a
 * metrics system scrapes /health/ready from every instance):
 *
 * - counters: timestamps of events (a job failed, an egress failed, an R2
 *   call errored, a 5xx answer), reported as counts over 15 and 60 minutes;
 * - workers: timed loops that are not queues (reminder tick, upload watch,
 *   stream health monitor, meeting transcription...), each with when it last
 *   ran, last succeeded and last failed, so a loop that silently stopped
 *   shows as stale.
 */

const HOUR = 3_600_000;
const MAX_EVENTS = 5000;
const events = new Map<string, number[]>();

export function bump(name: string, now = Date.now()): void {
  const list = events.get(name) ?? [];
  list.push(now);
  if (list.length > MAX_EVENTS || (list.length > 0 && now - list[0] > HOUR)) {
    const keep = list.filter((t) => now - t <= HOUR).slice(-MAX_EVENTS);
    events.set(name, keep);
    return;
  }
  events.set(name, list);
}

export interface CounterStat { last15m: number; last60m: number }

export function counters(now = Date.now()): Record<string, CounterStat> {
  const out: Record<string, CounterStat> = {};
  for (const [name, list] of events) {
    out[name] = { last15m: list.filter((t) => now - t <= 15 * 60_000).length, last60m: list.filter((t) => now - t <= HOUR).length };
  }
  return out;
}

export interface WorkerSpec {
  /** How often it should run; stale after 3 of these without a run. 0: runs on demand (no staleness). */
  everyMs: number;
  /** Shown in the report and the alert doc. */
  label: string;
}
export interface WorkerBeat { lastRunAt?: number; lastOkAt?: number; lastErrorAt?: number; lastError?: string; idle?: boolean; load?: Record<string, number> }

const workers = new Map<string, { spec: WorkerSpec; beat: WorkerBeat }>();

export function registerWorker(name: string, spec: WorkerSpec): void {
  if (!workers.has(name)) workers.set(name, { spec, beat: {} });
}

export function workerRan(name: string, ok: boolean, error?: string, now = Date.now()): void {
  const w = workers.get(name);
  if (!w) return;
  w.beat.lastRunAt = now;
  w.beat.idle = false;
  if (ok) w.beat.lastOkAt = now;
  else { w.beat.lastErrorAt = now; w.beat.lastError = error?.slice(0, 200); }
}

/** A loop with nothing to do (no live streams to watch): not stale. */
export function workerIdle(name: string, idle: boolean): void {
  const w = workers.get(name);
  if (w) w.beat.idle = idle;
}

export function workerLoad(name: string, load: Record<string, number>): void {
  const w = workers.get(name);
  if (w) w.beat.load = load;
}

export function workerBeats(): Array<{ name: string; spec: WorkerSpec; beat: WorkerBeat }> {
  return [...workers.entries()].map(([name, w]) => ({ name, spec: w.spec, beat: { ...w.beat } }));
}
