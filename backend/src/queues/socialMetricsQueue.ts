import Queue from 'bull';
import { env } from '../config/env';
import { sweepMetrics } from '../services/social/metrics/sweep';
import { logger } from '../utils/logger';
import { monitorQueue } from '../services/monitoring/jobs';
import { redisOptions } from '../config/redis';
import { workOn } from '../config/processRole';

/**
 * Results of published posts (services/social/metrics/sweep.ts): a Bull
 * repeatable job every 15 minutes reads whichever posts are due. How often a
 * post is due depends on its age (hourly for its first two days, then every
 * 6 hours, daily, every 3 days, weekly after 90 days), so the pass itself
 * can run often and stay cheap. A pass that throws is tried again with
 * growing waits; a post that fails backs off on its own (failureDelay).
 * Repeatable, so with several servers each pass still runs once.
 */

export const SWEEP_EVERY_MS = 15 * 60_000;

export const socialMetricsQueue = new Queue('social-metrics', { redis: redisOptions() });
const watch = monitorQueue(socialMetricsQueue);

workOn(socialMetricsQueue).process(watch(async () => {
  const r = await sweepMetrics();
  if (r.read || r.failed) logger.info('Post results read', { ...r });
  return r;
}));

socialMetricsQueue.on('failed', (_job, err) => logger.error('Post results pass failed', { error: err.message }));
socialMetricsQueue.on('error', (error) => logger.error('Post results queue error', error));

export async function startMetricsSweep(): Promise<void> {
  if (!env.SOCIAL_METRICS_ENABLED) return;
  await socialMetricsQueue.add({}, {
    repeat: { every: SWEEP_EVERY_MS }, jobId: 'social-metrics-sweep', attempts: 3, backoff: { type: 'exponential', delay: 60_000 }, removeOnComplete: 20, removeOnFail: 50,
  });
  logger.info('Post results sweep scheduled (every 15 min)');
}
