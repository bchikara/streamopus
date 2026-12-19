import Queue from 'bull';
import { isTarget, type EnhanceTarget } from '../services/audioEnhance/plan';
import { makeEnhanced } from '../services/audioEnhance/store';
import { monitorQueue } from '../services/monitoring/jobs';
import { logger } from '../utils/logger';
import { redisOptions } from '../config/redis';
import { workOn } from '../config/processRole';

/**
 * Makes enhanced renditions of a take's sound in the background
 * (services/audioEnhance/store.ts makeEnhanced), one job per take and
 * loudness target. The row is the lock, so a job that runs twice does the
 * work once; a restart mid-job leaves a row whose heartbeat stops, and the
 * session page's next ask queues it again.
 */

export interface AudioEnhanceJob { recordingId: string; target: EnhanceTarget }

export const audioEnhanceQueue = new Queue<AudioEnhanceJob>('audio-enhance', {
  redis: redisOptions(),
  settings: { lockDuration: 60_000, stalledInterval: 30_000, maxStalledCount: 3 },
});
const watch = monitorQueue(audioEnhanceQueue);

export function enqueueEnhance(recordingId: string, target: EnhanceTarget): Promise<unknown> {
  return audioEnhanceQueue.add({ recordingId, target }, {
    // A new id per ask: a finished or failed job with the same id would make Bull ignore the add.
    jobId: `enhance-${recordingId}-${target}-${Date.now()}`,
    // One try: a failure is marked on the row and shown with Try again.
    attempts: 1,
    removeOnComplete: 100,
    removeOnFail: 100,
  });
}

workOn(audioEnhanceQueue).process(1, watch(async (job) => {
  if (!isTarget(job.data.target)) return;
  await makeEnhanced(job.data.recordingId, job.data.target);
}));

audioEnhanceQueue.on('failed', (job, err) => {
  logger.error('Audio enhance job failed', { recordingId: job?.data?.recordingId, target: job?.data?.target, error: err.message });
});

audioEnhanceQueue.on('error', (error) => {
  logger.error('Audio enhance queue error', error);
});
