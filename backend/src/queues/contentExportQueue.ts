import Queue from 'bull';
import { ContentExport } from '../models/ContentExport';
import { buildContentExport } from '../services/contentExport/build';
import { expireExports } from '../services/contentExport/store';
import { logger } from '../utils/logger';
import { monitorQueue } from '../services/monitoring/jobs';
import { redisOptions } from '../config/redis';
import { workOn } from '../config/processRole';

/**
 * "Download all my content" (services/contentExport/): one job per request
 * builds the archive parts, one at a time on this queue (they read and write
 * a lot of storage); an hourly repeatable job removes parts past their 7 days
 * and fails builds that stalled. A build that throws is tried once more; the
 * last failure marks the row failed with a plain line for Settings.
 */

export const EXPIRE_EVERY_MS = 60 * 60_000;

type Job = { kind: 'build'; id: string } | { kind: 'expire' };

export const contentExportQueue = new Queue<Job>('content-export', { redis: redisOptions() });
const watch = monitorQueue(contentExportQueue);

workOn(contentExportQueue).process(1, watch(async (job) => {
  if (job.data.kind === 'expire') return expireExports();
  return buildContentExport(job.data.id);
}));

contentExportQueue.on('failed', (job, err) => {
  logger.error('Content export job failed', { kind: job?.data?.kind, attempt: job?.attemptsMade, error: err.message });
  if (job?.data?.kind !== 'build' || job.attemptsMade < (job.opts.attempts ?? 1)) return;
  void ContentExport.updateOne({ _id: job.data.id, status: { $in: ['queued', 'building'] } }, { $set: { status: 'failed', error: 'The download could not be made. Try again, or ask support if it keeps failing.' }, $unset: { claim: '' } })
    .catch((e: Error) => logger.error('Could not mark the content export failed', { error: e.message }));
});
contentExportQueue.on('error', (error) => logger.error('Content export queue error', error));

export function enqueueContentExport(id: string): Promise<unknown> {
  return contentExportQueue.add({ kind: 'build', id }, { jobId: `content-export-${id}`, attempts: 2, backoff: { type: 'fixed', delay: 60_000 }, removeOnComplete: 50, removeOnFail: 50 });
}

export async function startContentExportExpiry(): Promise<void> {
  await contentExportQueue.add({ kind: 'expire' }, { repeat: { every: EXPIRE_EVERY_MS }, jobId: 'content-export-expire', attempts: 2, removeOnComplete: 10, removeOnFail: 20 });
}
