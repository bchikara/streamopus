// The shared runner: settings from the environment, the TARGET check, timed
// calls, and a closed-loop phase with ramp, duration and optional pacing.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkTarget } from './guard.mjs';
import { printErr } from './report.mjs';

/** @typedef {import('./stats.mjs').Sample} Sample */

export const KIT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/**
 * An integer setting from the environment.
 * @param {string} name
 * @param {number} fallback
 * @param {{ min?: number, max?: number }} [range]
 */
export function intEnv(name, fallback, range = {}) {
  const raw = process.env[name];
  const n = raw === undefined || raw === '' ? fallback : Number(raw);
  if (!Number.isFinite(n)) throw new Error(`${name} must be a number, got ${raw}`);
  const min = range.min ?? 0;
  const max = range.max ?? Number.MAX_SAFE_INTEGER;
  return Math.min(max, Math.max(min, Math.round(n)));
}

/** @param {string} name */
export function strEnv(name, fallback = '') {
  const v = process.env[name];
  return v === undefined || v === '' ? fallback : v;
}

/**
 * Checks TARGET and stops the process with exit code 2 when it is refused.
 * Every script calls this before anything else touches the network.
 * @param {string} script
 * @returns {URL}
 */
export function requireTarget(script) {
  const r = checkTarget(process.env);
  if (!r.ok) {
    printErr(`${script}: refused. ${r.reason}`);
    process.exit(2);
  }
  return r.url;
}

/** Where reports go: LOAD_OUT_DIR, default scripts/load/.results (git-ignored). */
export function outDir() {
  return strEnv('LOAD_OUT_DIR', path.join(KIT_DIR, '.results'));
}

/** @param {number} ms */
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Milliseconds since an arbitrary start, sub-millisecond. */
export const now = () => performance.now();

/**
 * Times one async call into a Sample. A thrown error becomes a failed sample named after the error.
 * @template T
 * @param {string} label
 * @param {() => Promise<{ status: number | string, ok: boolean, value: T }>} fn
 * @returns {Promise<{ sample: Sample, value: T | undefined }>}
 */
export async function timed(label, fn) {
  const t0 = now();
  try {
    const { status, ok, value } = await fn();
    return { sample: { label, ok, status, ms: now() - t0 }, value };
  } catch (error) {
    // undici reports a network failure as TypeError('fetch failed') with the reason in `cause` (ECONNRESET, UND_ERR_SOCKET...).
    const cause = error instanceof Error && error.cause && typeof error.cause === 'object' ? /** @type {{ code?: unknown }} */ (error.cause).code : undefined;
    const name = typeof cause === 'string' ? cause : error instanceof Error ? (error.name === 'Error' ? error.message.slice(0, 40) : error.name) : 'error';
    return { sample: { label, ok: false, status: name, ms: now() - t0 }, value: undefined };
  }
}

/**
 * @typedef {object} PhaseOptions
 * @property {number} concurrency   workers running the task in a loop
 * @property {number} rampSec       workers start evenly spread over this time
 * @property {number} durationSec   total time, ramp included
 * @property {number} [rps]         overall target rate; each worker is paced to rps/concurrency (0 = flat out)
 * @property {(worker: number, iteration: number) => Promise<Sample[]>} task
 */

/**
 * Runs a phase and returns every sample plus how long it really ran.
 * Closed loop: a worker waits for its previous call, so a slow server lowers
 * the rate instead of piling up requests (the report shows the real rate).
 * @param {PhaseOptions} o
 * @returns {Promise<{ samples: Sample[], windowSec: number }>}
 */
export async function runPhase(o) {
  /** @type {Sample[]} */
  const samples = [];
  const start = now();
  const end = start + o.durationSec * 1000;
  const gapMs = o.rps && o.rps > 0 ? (1000 * o.concurrency) / o.rps : 0;
  const worker = async (/** @type {number} */ w) => {
    await sleep(o.concurrency > 1 ? (o.rampSec * 1000 * w) / o.concurrency : 0);
    for (let i = 0; now() < end; i++) {
      const t0 = now();
      samples.push(...(await o.task(w, i)));
      const wait = gapMs - (now() - t0);
      if (wait > 0) await sleep(Math.min(wait, Math.max(0, end - now())));
    }
  };
  await Promise.all(Array.from({ length: o.concurrency }, (_, w) => worker(w)));
  return { samples, windowSec: Math.round((now() - start) / 100) / 10 };
}

/**
 * Runs fn over items with at most `limit` in flight, keeping order of results.
 * @template T, R
 * @param {T[]} items
 * @param {number} limit
 * @param {(item: T, index: number) => Promise<R>} fn
 * @returns {Promise<R[]>}
 */
export async function pool(items, limit, fn) {
  /** @type {R[]} */
  const out = new Array(items.length);
  let next = 0;
  const lane = async () => {
    while (next < items.length) { const i = next++; out[i] = await fn(items[i], i); }
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, lane));
  return out;
}

/** A short random id for names and emails of one run. */
export function runId() {
  return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}
