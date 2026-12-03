import Queue from 'bull';
import { env } from '../config/env';
import { logger } from '../utils/logger';
import { monitorQueue } from '../services/monitoring/jobs';
import { attemptDelivery } from '../services/webhooks/attempt';
import { MAX_ATTEMPTS, retryWaitMs } from '../utils/webhookRules';
import { WebhookDelivery, type IDeliveryAttempt } from '../models/Webhook';
import { redisOptions } from '../config/redis';
import { workOn } from '../config/processRole';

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
  redis: redisOptions(),
  prefix: env.SOCIAL_QUEUE_PREFIX,
});

const watch = monitorQueue(webhookQueue);

async function addAttempt(deliveryId: string, attempt: number, delayMs: number, test: boolean): Promise<void> {
  await webhookQueue.add({ deliveryId, attempt, test }, {
    jobId: `${deliveryId}:${attempt}`, delay: delayMs, attempts: 2, backoff: { type: 'fixed', delay: 30_000 }, removeOnComplete: 200, removeOnFail: 200,
  });
}

workOn(webhookQueue).process(4, watch(async (job) => {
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

/** What a delivery still waiting needs after a restart: its next automatic attempt and when. Pure. */
export function nextTurn(d: { status: string; test: boolean; attempts: Array<Pick<IDeliveryAttempt, 'manual'>>; nextAttemptAt?: Date | null }, now: number): { attempt: number; delayMs: number } {
  const attempt = d.attempts.filter((a) => !a.manual).length + 1;
  const delayMs = d.status === 'retrying' && d.nextAttemptAt ? Math.max(0, new Date(d.nextAttemptAt).getTime() - now) : 0;
  return { attempt, delayMs };
}

/**
 * After a restart or a lost Redis (the recoverSocialPosts pattern): every
 * delivery Mongo says is still on its way (pending or retrying) and that has
 * no live job gets its next attempt back, at its own time; one with a job
 * waiting or running is left alone, so nothing is sent twice by recovery.
 * A finished job left behind under the same name is cleared first (Bull
 * would otherwise ignore the add). Returns how many were queued.
 */
export async function recoverWebhookDeliveries(now = Date.now()): Promise<number> {
  const rows = await WebhookDelivery.find({ status: { $in: ['pending', 'retrying'] }, purgeAt: { $gt: new Date(now) } })
    .select('status test attempts nextAttemptAt').lean<Array<{ _id: unknown; status: string; test: boolean; attempts: IDeliveryAttempt[]; nextAttemptAt?: Date | null }>>();
  let queued = 0;
  for (const r of rows) {
    const id = String(r._id);
    const turn = nextTurn(r, now);
    try {
      const job = await webhookQueue.getJob(`${id}:${turn.attempt}`);
      const state = job ? await job.getState().catch(() => 'unknown') : 'missing';
      if (state !== 'missing' && state !== 'completed' && state !== 'failed') continue;
      if (job) await job.remove().catch(() => undefined);
      await addAttempt(id, turn.attempt, turn.delayMs, r.test);
      queued++;
    } catch (e) {
      logger.warn('Webhook delivery recovery failed', { deliveryId: id, error: (e as Error).message });
    }
  }
  if (queued) logger.info('Webhook deliveries re-queued after restart', { queued });
  return queued;
}
