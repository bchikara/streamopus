import Queue from 'bull';
import { env } from '../config/env';
import { runForRecording } from '../services/publisher/run';
import { recoverPublisherDrafts } from '../services/publisher/drafts';
import { logger } from '../utils/logger';
import { monitorQueue } from '../services/monitoring/jobs';
import { redisOptions } from '../config/redis';
import { workOn } from '../config/processRole';

/**
 * The Publisher worker (services/publisher/run.ts): one job per recording
 * whose clips are ready (queued at the end of clip detection) or per "Run
 * now". One at a time, so two runs never place drafts in the same posting
 * time. A run is safe to repeat (one draft per clip and account, ever).
 */

export interface PublisherJob { recordingId: string }

export const publisherQueue = new Queue<PublisherJob>('publisher', {
  redis: redisOptions(),
  prefix: env.SOCIAL_QUEUE_PREFIX,
});

const watch = monitorQueue(publisherQueue);

workOn(publisherQueue).process(1, watch(async (job) => {
  const sum = await runForRecording(job.data.recordingId);
  return sum ?? { skipped: 'off' };
}));

publisherQueue.on('failed', (job, err) => {
  logger.error('Publisher run failed', { recordingId: job?.data?.recordingId, error: err.message });
});

publisherQueue.on('error', (error) => {
  logger.error('Publisher queue error', error);
});

export async function addPublisherRun(recordingId: string): Promise<void> {
  await publisherQueue.add({ recordingId }, { attempts: 2, backoff: { type: 'exponential', delay: 30_000 }, removeOnComplete: 100, removeOnFail: 100 });
}

/** After a restart: approved drafts that did not reach the posting queue go on. */
export async function recoverPublisher(): Promise<void> {
  const n = await recoverPublisherDrafts();
  if (n) logger.info('Publisher drafts recovered', { approved: n });
}
