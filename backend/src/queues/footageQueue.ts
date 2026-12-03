import Queue from 'bull';
import type { FootageKind } from '../models/FootageJob';
import { isFootageKind, makeStored } from '../services/footage/store';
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
 */

export interface FootageJobData { trackId: string; kind: FootageKind }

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
    removeOnComplete: 100,
    removeOnFail: 100,
  });
}

workOn(footageQueue).process(1, watch(async (job) => {
  if (!isFootageKind(job.data.kind)) return;
  await makeStored(job.data.trackId, job.data.kind);
}));

footageQueue.on('failed', (job, err) => {
  logger.error('Footage job failed', { trackId: job?.data?.trackId, kind: job?.data?.kind, error: err.message });
});

footageQueue.on('error', (error) => {
  logger.error('Footage queue error', error);
});
