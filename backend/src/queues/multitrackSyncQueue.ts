import Queue from 'bull';
import { runMultitrack, type JobMode } from '../services/multitrack/multitrackJob';
import { logger } from '../utils/logger';
import { monitorQueue } from '../services/monitoring/jobs';
import { redisOptions } from '../config/redis';
import { workOn } from '../config/processRole';

/**
 * Builds a multitrack import once its files are in, and again after a file
 * is moved by hand (services/multitrack/multitrackJob.ts). One at a time: it
 * decodes and re-encodes whole recordings.
 */

export interface MultitrackJob { recordingId: string; mode: JobMode; rev: number }

export const multitrackSyncQueue = new Queue<MultitrackJob>('multitrack-sync', {
  redis: redisOptions(),
  settings: { lockDuration: 120_000, stalledInterval: 60_000, maxStalledCount: 3 },
});
const watch = monitorQueue(multitrackSyncQueue);

export function enqueueMultitrack(data: MultitrackJob): Promise<unknown> {
  return multitrackSyncQueue.add(data, {
    jobId: `multitrack-${data.recordingId}-${data.mode}-${data.rev}`,
    attempts: data.mode === 'sync' ? 2 : 1,
    backoff: { type: 'fixed', delay: 10_000 },
    removeOnComplete: 200,
    removeOnFail: 200,
  });
}

workOn(multitrackSyncQueue).process(1, watch(async (job) => {
  await runMultitrack(job.data.recordingId, job.data.mode);
}));

multitrackSyncQueue.on('failed', (job, err) => {
  logger.error('Multitrack sync job failed', { recordingId: job?.data?.recordingId, mode: job?.data?.mode, attempt: job?.attemptsMade, error: err.message });
});

multitrackSyncQueue.on('error', (error) => {
  logger.error('Multitrack sync queue error', error);
});
