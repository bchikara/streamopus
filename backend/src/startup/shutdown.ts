import mongoose from 'mongoose';
import { env } from '../config/env';
import { registeredQueues } from '../services/monitoring/jobs';
import { logger } from '../utils/logger';

/**
 * Graceful stop on SIGTERM / SIGINT (a deploy, a scale-down, Ctrl-C):
 *
 *   1. draining: /health/ready answers 503 so the load balancer stops sending traffic
 *   2. the caller's own steps (API: close sockets and the HTTP server; worker: its health port)
 *   3. every queue closes: no new jobs are taken, running ones get the time left to finish
 *   4. the database connection closes, then the process exits
 *
 * Everything shares one deadline (SHUTDOWN_TIMEOUT_MS, default 25 s; keep it
 * under the platform's stop grace period). A job still running at the deadline
 * is retried by Bull's stalled-job check on another worker; an export is
 * continued by the next worker (queues/editExportQueue.ts kills its ffmpeg at once).
 */

let draining = false;
export const isDraining = (): boolean => draining;

export interface ShutdownStep { name: string; run: () => Promise<void> }

const within = (p: Promise<void>, ms: number): Promise<'done' | 'timeout'> =>
  Promise.race([p.then(() => 'done' as const), new Promise<'timeout'>((r) => setTimeout(() => r('timeout'), Math.max(0, ms)).unref())]);

async function runStep(step: ShutdownStep, deadline: number): Promise<void> {
  try {
    const r = await within(step.run(), deadline - Date.now());
    if (r === 'timeout') logger.warn(`Shutdown: ${step.name} did not finish in time`);
  } catch (error) {
    logger.warn(`Shutdown: ${step.name} failed`, { error: (error as Error).message });
  }
}

const closeQueues = async (): Promise<void> => {
  await Promise.all([...registeredQueues().values()].map((q) => q.close().catch(() => undefined)));
};

/** Installs the handlers once. `steps` run first, in order; queues and the database follow. */
export function installShutdown(steps: ShutdownStep[]): void {
  let started = false;
  const stop = (signal: string) => {
    // Repeat signals are ignored: editExportQueue re-raises the first one after killing its ffmpeg.
    if (started) return;
    started = true;
    draining = true;
    const deadline = Date.now() + env.SHUTDOWN_TIMEOUT_MS;
    logger.info(`Shutdown: ${signal} received, draining (up to ${Math.round(env.SHUTDOWN_TIMEOUT_MS / 1000)} s)`);
    // Hard stop if something hangs past the deadline.
    setTimeout(() => { logger.warn('Shutdown: deadline passed, exiting'); process.exit(1); }, env.SHUTDOWN_TIMEOUT_MS + 2000).unref();
    void (async () => {
      for (const step of steps) await runStep(step, deadline);
      await runStep({ name: 'queues', run: closeQueues }, deadline);
      await runStep({ name: 'database', run: () => mongoose.disconnect() }, deadline);
      logger.info('Shutdown: done');
      process.exit(0);
    })();
  };
  process.on('SIGTERM', () => stop('SIGTERM'));
  process.on('SIGINT', () => stop('SIGINT'));
}
