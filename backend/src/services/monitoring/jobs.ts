import type { Job, Queue } from 'bull';
import { runInContext, step } from './context';
import { alreadyReported, reportError } from './reporter';
import { bump, registerWorker, workerIdle, workerLoad, workerRan } from './signals';
import { QUEUE_SPECS, WORKER_SPECS } from './specs';
import { jobTags } from './tags';
import { logger } from '../../utils/logger';

/**
 * Watching for every queue and timed loop.
 *
 *   const watch = monitorQueue(takeAssemblyQueue);
 *   takeAssemblyQueue.process(watch(async (job) => { ... }));
 *
 * registers the queue for /health/ready (backlog, oldest waiting job), counts
 * failed and stalled jobs, and runs each job inside a monitoring context:
 * tags feature / queue / jobId / hashed session and recording, a breadcrumb
 * at start, and `step()` from anywhere inside adds more. A job that throws is
 * reported once with all of that, then rethrown so Bull retries as before.
 */

// Structural: any Bull queue, whatever its job data type.
type AnyQueue = Pick<Queue, 'name' | 'getJobCounts' | 'getWaiting' | 'on' | 'close'>;
const queues = new Map<string, AnyQueue>();

export const registeredQueues = (): Map<string, AnyQueue> => queues;

export function monitorQueue<T>(queue: Queue<T>): <R>(fn: (job: Job<T>) => Promise<R>) => (job: Job<T>) => Promise<R> {
  const name = queue.name;
  const spec = QUEUE_SPECS[name];
  const feature = spec?.feature ?? name;
  if (!queues.has(name)) {
    queues.set(name, queue as unknown as AnyQueue);
    queue.on('failed', () => bump(`queue-failed:${name}`));
    queue.on('completed', () => bump(`queue-done:${name}`));
    queue.on('stalled', (job: Job<T>) => {
      bump(`queue-stalled:${name}`);
      reportError(new Error(`Job stalled in ${name}`), jobTags({ feature, queue: name, jobId: job?.id, data: job?.data }));
    });
  }
  return (fn) => async (job) => runInContext(jobTags({ feature, queue: name, jobId: job.id, data: job.data }), async () => {
    step('job started', { attempt: job.attemptsMade + 1 });
    try {
      const r = await fn(job);
      step('job finished');
      return r;
    } catch (error) {
      step('job threw', { attempt: job.attemptsMade + 1 });
      // The processor may have logged it already (logger.error inside this context carries the same tags).
      if (!alreadyReported((error as Error)?.message)) reportError(error, { attempt: String(job.attemptsMade + 1) });
      throw error;
    }
  });
}

/**
 * Runs one pass of a timed loop inside a monitoring context and records its
 * heartbeat. Errors are reported (with tags) and swallowed: a loop keeps going.
 */
export async function runTick(name: string, fn: () => Promise<unknown>): Promise<void> {
  const spec = WORKER_SPECS[name];
  registerWorker(name, { label: spec?.label ?? name, everyMs: spec?.everyMs ?? 0 });
  await runInContext({ feature: name, worker: name }, async () => {
    try {
      await fn();
      workerRan(name, true);
    } catch (error) {
      workerRan(name, false, (error as Error).message);
      logger.warn(`${spec?.label ?? name} failed`, { error: (error as Error).message });
      reportError(error);
    }
  });
}

/** For loops measured from elsewhere (stream monitor, meeting transcription). */
export function noteWorker(name: string, ok: boolean, error?: unknown): void {
  const spec = WORKER_SPECS[name];
  registerWorker(name, { label: spec?.label ?? name, everyMs: spec?.everyMs ?? 0 });
  workerRan(name, ok, error instanceof Error ? error.message : error === undefined ? undefined : String(error));
}

export function noteWorkerIdle(name: string, idle: boolean): void {
  const spec = WORKER_SPECS[name];
  registerWorker(name, { label: spec?.label ?? name, everyMs: spec?.everyMs ?? 0 });
  workerIdle(name, idle);
}

// Every known loop shows in /health from boot: not-started until its first pass; the stream monitor idles until a stream starts.
for (const [name, s] of Object.entries(WORKER_SPECS)) registerWorker(name, s);
workerIdle('stream-health', true);
workerIdle('live-viewers', true);

export function noteWorkerLoad(name: string, load: Record<string, number>): void {
  const spec = WORKER_SPECS[name];
  registerWorker(name, { label: spec?.label ?? name, everyMs: spec?.everyMs ?? 0 });
  workerLoad(name, load);
}
