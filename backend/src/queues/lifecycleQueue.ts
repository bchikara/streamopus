import Queue from 'bull';
import { runLifecycleTick } from '../services/lifecycle/tick';
import { logger } from '../utils/logger';
import { monitorQueue } from '../services/monitoring/jobs';
import { redisOptions } from '../config/redis';
import { workOn } from '../config/processRole';

/**
 * Lifecycle and billing reminder email (services/lifecycle/tick.ts): an
 * hourly Bull repeatable pass. Repeatable, so with several servers each pass
 * still runs once; every email is claimed per (account, kind, key) before it
 * goes, so an overlapping or retried pass never sends one twice.
 */

export const LIFECYCLE_EVERY_MS = 60 * 60_000;

export const lifecycleQueue = new Queue('lifecycle-email', { redis: redisOptions() });
const watch = monitorQueue(lifecycleQueue);

workOn(lifecycleQueue).process(watch(async () => runLifecycleTick()));

lifecycleQueue.on('failed', (_job, err) => logger.error('Lifecycle email pass failed', { error: err.message }));
lifecycleQueue.on('error', (error) => logger.error('Lifecycle email queue error', error));

export async function startLifecycleEmail(): Promise<void> {
  await lifecycleQueue.add({}, { repeat: { every: LIFECYCLE_EVERY_MS }, jobId: 'lifecycle-email-tick', attempts: 2, backoff: { type: 'exponential', delay: 60_000 }, removeOnComplete: 20, removeOnFail: 50 });
}
