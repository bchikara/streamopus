import type { Queue } from 'bull';
import { env, type ProcessRole } from './env';

/**
 * What this process runs (PROCESS_ROLE, docs/DEPLOY.md "Processes"):
 *
 *   all     the API, sockets, every queue's jobs and every timed loop (local development, one small server)
 *   api     HTTP + Socket.io only; queues are still loaded so the API can add jobs and report backlogs
 *   worker  queue jobs and timed loops (dist/worker.js); no public HTTP, a health port only
 */

export const runsJobs = (role: ProcessRole = env.PROCESS_ROLE): boolean => role !== 'api';

/**
 * Wrap a queue before registering its processor:
 *
 *   workOn(takeAssemblyQueue).process(watch(async (job) => { ... }));
 *
 * On an api process `process` does nothing, so jobs added there are run by the
 * worker processes; everything else (add, counts, events) is the queue itself.
 */
export function workOn<T>(queue: Queue<T>, role: ProcessRole = env.PROCESS_ROLE): Queue<T> {
  if (runsJobs(role)) return queue;
  return new Proxy(queue, {
    get(target, prop, receiver) {
      if (prop === 'process') return () => Promise.resolve();
      return Reflect.get(target, prop, receiver) as unknown;
    },
  });
}
