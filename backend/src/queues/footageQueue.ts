import Queue from 'bull';
import type { FootageKind } from '../models/FootageJob';
import { runFootageJob, type FootageJobData } from '../services/footage/runJob';
import { env } from '../config/env';
import { logger } from '../utils/logger';
import { monitorQueue } from '../services/monitoring/jobs';
import { redisOptions } from '../config/redis';
import { workOn } from '../config/processRole';

/**
 * Makes steadied copies and Keep-in-frame subject tracks in the background
 * (services/footage/store.ts makeStored), one job per track and kind. The row
 * is the lock, so a job that runs twice does the work once; a restart mid-job
 * leaves a row whose heartbeat stops, and the editor's next request queues it
 * again. One at a time per server: steadying re-encodes the whole picture.
 * Each run is stopped for real at FOOTAGE_JOB_TIMEOUT_MIN (services/jobAttempt.ts): its ffmpeg and upload are
 * killed through the attempt's signal, only the run still current writes 'ready', and a run that timed out
 * marks the row failed, so the editor asks again after the pause instead of waiting on it.
 */

export type { FootageJobData };

export const footageQueue = new Queue<FootageJobData>('footage', {
  redis: redisOptions(),
  settings: { lockDuration: 60_000, stalledInterval: 30_000, maxStalledCount: 3 },
});
const watch = monitorQueue(footageQueue);

export function enqueueFootage(trackId: string, kind: FootageKind): Promise<unknown> {
  return footageQueue.add({ trackId, kind }, {
    // A new id per request: a finished or failed job with the same id would make Bull ignore the add.
    jobId: `footage-${trackId}-${kind}-${Date.now()}`,
    // One try: a failure is marked on its row and asked for again by the editor after a pause (store.ts RETRY_MS).
    attempts: 1,
    timeout: env.FOOTAGE_JOB_TIMEOUT_MIN * 60_000,
    removeOnComplete: 100,
    removeOnFail: 100,
  });
}

workOn(footageQueue).process(1, watch((job) => runFootageJob(job)));

footageQueue.on('failed', (job, err) => {
  logger.error('Footage job failed', { trackId: job?.data?.trackId, kind: job?.data?.kind, error: err.message });
});

footageQueue.on('error', (error) => {
  logger.error('Footage queue error', error);
});
