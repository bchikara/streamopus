import Queue from 'bull';
import { env } from '../config/env';
import { logger } from '../utils/logger';
import { monitorQueue } from '../services/monitoring/jobs';
import { attemptDelivery } from '../services/webhooks/attempt';
import { MAX_ATTEMPTS, retryWaitMs } from '../utils/webhookRules';

/**
 * Outgoing webhook deliveries (services/webhooks/). One job per attempt: a
 * failed attempt queues the next one delayed by the webhook schedule (1 min,
 * 5 min, 30 min, 2 h, 5 h, 10 h, 24 h), named `<delivery>:<attempt>` so it is
 * never queued twice. A receiver that is down is the customer's failure, not
 * ours, so it does not throw: thrown jobs (and the queue's failed-job alert)
 * stay for Cue's own errors. Test sends have one attempt; a Resend
 * (`manual`) has one attempt and never starts a retry chain.
 */

export interface WebhookJob { deliveryId: string; attempt: number; test?: boolean; manual?: boolean }

export const webhookQueue = new Queue<WebhookJob>('webhook-delivery', {
  redis: { host: env.REDIS_HOST, port: env.REDIS_PORT },
  prefix: env.SOCIAL_QUEUE_PREFIX,
});

const watch = monitorQueue(webhookQueue);

async function addAttempt(deliveryId: string, attempt: number, delayMs: number, test: boolean): Promise<void> {
  await webhookQueue.add({ deliveryId, attempt, test }, {
    jobId: `${deliveryId}:${attempt}`, delay: delayMs, attempts: 2, backoff: { type: 'fixed', delay: 30_000 }, removeOnComplete: 200, removeOnFail: 200,
  });
}

webhookQueue.process(4, watch(async (job) => {
  const { deliveryId, attempt, test, manual } = job.data;
  if (manual) return { outcome: await attemptDelivery(deliveryId, attempt, true, undefined, true) };
  const last = Boolean(test) || attempt >= MAX_ATTEMPTS;
  const outcome = await attemptDelivery(deliveryId, attempt, last);
  if (outcome === 'retry') await addAttempt(deliveryId, attempt + 1, retryWaitMs(attempt, env.WEBHOOK_BACKOFF_SCALE), false);
  return { outcome };
}));

webhookQueue.on('failed', (job, err) => {
  logger.error('Webhook delivery job failed', { deliveryId: job?.data?.deliveryId, error: err.message });
});

webhookQueue.on('error', (error) => {
  logger.error('Webhook queue error', error);
});

export async function enqueueDelivery(deliveryId: string, test = false): Promise<void> {
  await addAttempt(deliveryId, 1, 0, test);
}

/**
 * Resend: one manual attempt, now. Named by the attempts already logged, so a
 * double click while it is queued adds one job, not two. Returns false when
 * one is already waiting.
 */
export async function enqueueResend(deliveryId: string, loggedAttempts: number): Promise<boolean> {
  const jobId = `${deliveryId}:manual:${loggedAttempts}`;
  const existing = await webhookQueue.getJob(jobId);
  if (existing && !(await existing.isCompleted()) && !(await existing.isFailed())) return false;
  if (existing) await existing.remove().catch(() => undefined);
  await webhookQueue.add({ deliveryId, attempt: loggedAttempts + 1, manual: true }, { jobId, attempts: 1, removeOnComplete: 200, removeOnFail: 200 });
  return true;
}
