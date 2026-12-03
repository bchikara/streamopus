import Queue from 'bull';
import { isStrength, type CleanStrength } from '../services/cleanSound/chain';
import { makeStored } from '../services/cleanSound/store';
import { logger } from '../utils/logger';
import { monitorQueue } from '../services/monitoring/jobs';
import { redisOptions } from '../config/redis';
import { workOn } from '../config/processRole';

/**
 * Makes cleaned copies of sound tracks in the background
 * (services/cleanSound/store.ts makeStored), one job per track and strength.
 * The row is the lock, so a job that runs twice (a retry, a second server)
 * does the work once. A restart mid-job leaves a row whose heartbeat stops;
 * the editor's next request queues it again.
 */

export interface CleanSoundJob { trackId: string; strength: CleanStrength }

export const cleanSoundQueue = new Queue<CleanSoundJob>('clean-sound', {
  redis: redisOptions(),
  settings: { lockDuration: 60_000, stalledInterval: 30_000, maxStalledCount: 3 },
});
const watch = monitorQueue(cleanSoundQueue);

export function enqueueClean(trackId: string, strength: CleanStrength): Promise<unknown> {
  return cleanSoundQueue.add({ trackId, strength }, {
    // A new id per request: a finished or failed job with the same id would make Bull ignore the add.
    jobId: `clean-${trackId}-${strength}-${Date.now()}`,
    // One try: a failed copy is marked on its row and asked for again by the editor after a pause (store.ts RETRY_MS).
    attempts: 1,
    removeOnComplete: 100,
    removeOnFail: 100,
  });
}

workOn(cleanSoundQueue).process(2, watch(async (job) => {
  if (!isStrength(job.data.strength)) return;
  await makeStored(job.data.trackId, job.data.strength);
}));

cleanSoundQueue.on('failed', (job, err) => {
  logger.error('Clean sound job failed', { trackId: job?.data?.trackId, strength: job?.data?.strength, attempt: job?.attemptsMade, error: err.message });
});

cleanSoundQueue.on('error', (error) => {
  logger.error('Clean sound queue error', error);
});
