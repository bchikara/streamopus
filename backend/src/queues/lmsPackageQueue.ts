import Queue from 'bull';
import { LmsPackage } from '../models/LmsPackage';
import { buildLmsPackage } from '../services/lms/build';
import { expirePackages } from '../services/lms/store';
import { logger } from '../utils/logger';
import { monitorQueue } from '../services/monitoring/jobs';
import { redisOptions } from '../config/redis';
import { workOn } from '../config/processRole';

/**
 * Export for LMS (services/lms/): one job per package builds its SCORM zip,
 * two at a time (each downloads one video and writes one zip); an hourly
 * repeatable job deletes zips past their 7 days and fails builds that stalled.
 * A build that throws is tried once more; the last failure marks the row failed.
 */

export const EXPIRE_EVERY_MS = 60 * 60_000;

type Job = { kind: 'build'; id: string } | { kind: 'expire' };

export const lmsPackageQueue = new Queue<Job>('lms-package', { redis: redisOptions() });
const watch = monitorQueue(lmsPackageQueue);

workOn(lmsPackageQueue).process(2, watch(async (job) => {
  if (job.data.kind === 'expire') return expirePackages();
  return buildLmsPackage(job.data.id);
}));

lmsPackageQueue.on('failed', (job, err) => {
  logger.error('LMS package job failed', { kind: job?.data?.kind, attempt: job?.attemptsMade, error: err.message });
  if (job?.data?.kind !== 'build' || job.attemptsMade < (job.opts.attempts ?? 1)) return;
  void LmsPackage.updateOne({ _id: job.data.id, status: { $in: ['queued', 'building'] } }, { $set: { status: 'failed', error: 'The package could not be made. Try again, or ask support if it keeps failing.' }, $unset: { claim: '' } })
    .catch((e: Error) => logger.error('Could not mark the LMS package failed', { error: e.message }));
});
lmsPackageQueue.on('error', (error) => logger.error('LMS package queue error', error));

export function enqueueLmsPackage(id: string): Promise<unknown> {
  return lmsPackageQueue.add({ kind: 'build', id }, { jobId: `lms-package-${id}`, attempts: 2, backoff: { type: 'fixed', delay: 30_000 }, removeOnComplete: 50, removeOnFail: 50 });
}

export async function startLmsPackageExpiry(): Promise<void> {
  await lmsPackageQueue.add({ kind: 'expire' }, { repeat: { every: EXPIRE_EVERY_MS }, jobId: 'lms-package-expire', attempts: 2, removeOnComplete: 10, removeOnFail: 20 });
}
