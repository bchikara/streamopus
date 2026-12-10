import Queue from 'bull';
import { env } from '../config/env';
import { logger } from '../utils/logger';
import { monitorQueue } from '../services/monitoring/jobs';
import { redisOptions } from '../config/redis';
import { workOn } from '../config/processRole';
import { CrmSync } from '../models/CrmSync';
import { runSync } from '../services/crm/sync';

/**
 * Webinar CRM sync (services/crm/sync.ts): one job per attempt of one turn,
 * named `<sync>:<seq>:<attempt>` so it is never queued twice. A failed
 * attempt queues the next one itself, delayed by the CRM retry schedule; a
 * vendor that refuses or is down never throws (those are recorded on the
 * contact and told to the host), so thrown jobs stay Cue's own errors.
 */

export interface CrmSyncJob { syncId: string; seq: number; attempt: number }

export const crmSyncQueue = new Queue<CrmSyncJob>('crm-sync', { redis: redisOptions(), prefix: env.SOCIAL_QUEUE_PREFIX });

const watch = monitorQueue(crmSyncQueue);

workOn(crmSyncQueue).process(2, watch(async (job) => {
  const { syncId, seq, attempt } = job.data;
  return { outcome: await runSync(syncId, seq, attempt) };
}));

crmSyncQueue.on('failed', (job, err) => {
  logger.error('CRM sync job failed', { syncId: job?.data?.syncId, error: err.message });
});

crmSyncQueue.on('error', (error) => {
  logger.error('CRM sync queue error', error);
});

export async function enqueueCrmSync(data: CrmSyncJob, delayMs: number): Promise<void> {
  await crmSyncQueue.add(data, {
    jobId: `${data.syncId}:${data.seq}:${data.attempt}`, delay: Math.max(0, delayMs), attempts: 2, backoff: { type: 'fixed', delay: 30_000 },
    removeOnComplete: 500, removeOnFail: 200,
  });
}

/**
 * After a restart or a lost Redis: every contact Mongo says is still on its
 * way (pending or retrying) gets its turn back at its own time; a finished
 * job left under the same name is cleared first (Bull would ignore the add).
 * Returns how many were queued.
 */
export async function recoverCrmSyncs(now = Date.now()): Promise<number> {
  const rows = await CrmSync.find({ state: { $in: ['pending', 'retrying'] } }).select('seq attempts nextTryAt state').limit(20_000)
    .lean<Array<{ _id: unknown; seq: number; attempts: number; nextTryAt?: Date | null; state: string }>>();
  let queued = 0;
  for (const r of rows) {
    const attempt = r.state === 'retrying' ? r.attempts + 1 : 1;
    const jobId = `${String(r._id)}:${r.seq}:${attempt}`;
    const existing = await crmSyncQueue.getJob(jobId);
    if (existing && !(await existing.isCompleted()) && !(await existing.isFailed())) continue;
    if (existing) await existing.remove().catch(() => undefined);
    await enqueueCrmSync({ syncId: String(r._id), seq: r.seq, attempt }, r.nextTryAt ? new Date(r.nextTryAt).getTime() - now : 0);
    queued++;
  }
  return queued;
}
