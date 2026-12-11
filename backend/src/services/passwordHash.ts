import os from 'os';
import { Worker } from 'worker_threads';
import bcrypt from 'bcryptjs';
import { logger } from '../utils/logger';

/**
 * Password hashing off the event loop (load test 2026-12-10: bcryptjs at cost
 * 12 on the API's only thread made sign-ins about 1 to 3 a second per process
 * and every other request waited behind them).
 *
 * The same bcryptjs, cost and hash format run in a small pool of worker
 * threads, so every stored hash stays valid and nothing new is installed.
 * A worker that cannot start (or dies) falls back to bcryptjs in this thread
 * for that call: slower for everyone, never a refused sign-in.
 */

export const PASSWORD_COST = 12;

type Task =
  | { op: 'hash'; plain: string; cost: number }
  | { op: 'compare'; plain: string; hash: string };
interface Pending { task: Task; resolve: (v: string | boolean) => void; reject: (e: Error) => void }
interface Slot { worker: Worker; busy: Pending | null }

// Runs inside each worker thread (CommonJS eval): one task at a time, answered by message.
const WORKER_SOURCE = `
const { parentPort, workerData } = require('worker_threads');
const bcrypt = require(workerData.bcryptPath);
parentPort.on('message', (t) => {
  try {
    const value = t.op === 'hash' ? bcrypt.hashSync(t.plain, t.cost) : bcrypt.compareSync(t.plain, t.hash);
    parentPort.postMessage({ ok: true, value });
  } catch (e) {
    parentPort.postMessage({ ok: false, error: String(e && e.message || e) });
  }
});
`;

const slots: Slot[] = [];
const waiting: Pending[] = [];
let broken = false;

/** Up to 4 threads, one core left for the event loop; one on a single-core machine (the OS still shares the core fairly). */
function poolSize(): number {
  const cores = typeof os.availableParallelism === 'function' ? os.availableParallelism() : os.cpus().length;
  return Math.max(1, Math.min(4, cores - 1));
}

function bcryptPath(): string | null {
  try { return require.resolve('bcryptjs'); } catch { return null; }
}

/** The same work in this thread (bcryptjs async still splits it into slices). */
function runHere(task: Task): Promise<string | boolean> {
  return task.op === 'hash' ? bcrypt.hash(task.plain, task.cost) : bcrypt.compare(task.plain, task.hash);
}

function finish(slot: Slot, answer: { ok: boolean; value?: string | boolean; error?: string }): void {
  const job = slot.busy;
  slot.busy = null;
  slot.worker.unref();
  if (job) {
    if (answer.ok && answer.value !== undefined) job.resolve(answer.value);
    else job.reject(new Error(answer.error ?? 'Password hashing failed'));
  }
  next(slot);
}

function spawn(): Slot | null {
  const path = bcryptPath();
  if (!path) return null;
  try {
    const worker = new Worker(WORKER_SOURCE, { eval: true, workerData: { bcryptPath: path } });
    const slot: Slot = { worker, busy: null };
    worker.unref();
    worker.on('message', (m: { ok: boolean; value?: string | boolean; error?: string }) => finish(slot, m));
    worker.on('error', (e: Error) => logger.warn('Password hash worker failed', { error: e.message }));
    worker.on('exit', () => {
      const i = slots.indexOf(slot);
      if (i >= 0) slots.splice(i, 1);
      // The task it held runs here instead, so the person still signs in.
      if (slot.busy) runHere(slot.busy.task).then(slot.busy.resolve, slot.busy.reject);
    });
    return slot;
  } catch (e) {
    logger.warn('Password hash workers unavailable; hashing on the main thread', { error: (e as Error).message });
    return null;
  }
}

function next(slot: Slot): void {
  const job = waiting.shift();
  if (!job) return;
  slot.busy = job;
  slot.worker.ref();
  slot.worker.postMessage(job.task);
}

function run(task: Task): Promise<string | boolean> {
  if (broken) return runHere(task);
  return new Promise((resolve, reject) => {
    waiting.push({ task, resolve, reject });
    const idle = slots.find((s) => !s.busy);
    if (idle) return next(idle);
    if (slots.length < poolSize()) {
      const made = spawn();
      if (made) { slots.push(made); return next(made); }
      if (!slots.length) {
        broken = true;
        const job = waiting.splice(0);
        for (const j of job) runHere(j.task).then(j.resolve, j.reject);
      }
    }
  });
}

/** A bcrypt hash of `plain` at the account cost (12), made off the event loop. */
export async function hashPassword(plain: string, cost = PASSWORD_COST): Promise<string> {
  const v = await run({ op: 'hash', plain, cost });
  if (typeof v !== 'string') throw new Error('Password hashing failed');
  return v;
}

/** Whether `plain` matches a stored bcrypt hash (any cost), checked off the event loop. */
export async function verifyPassword(plain: string, hash: string): Promise<boolean> {
  return (await run({ op: 'compare', plain, hash })) === true;
}

/** Stops the workers (graceful shutdown and checks). */
export async function closePasswordHashing(): Promise<void> {
  await Promise.all(slots.splice(0).map((s) => s.worker.terminate()));
}
