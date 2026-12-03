import Queue from 'bull';
import { prepareGaveUp, prepareRecording } from '../services/media/prepare';
import { prepareTakePreview } from '../services/media/takePreview';
import { logger } from '../utils/logger';
import { monitorQueue } from '../services/monitoring/jobs';
import { redisOptions } from '../config/redis';
import { workOn } from '../config/processRole';

/**
 * Gets each added file ready for the editor (services/media/prepare.ts): read
 * it, store what it holds, make a browser copy when needed, start the
 * transcript. One job per recording. A restart mid-job runs it again from
 * the top (each step overwrites its own result), and the copy is made in
 * ffmpeg outside this process, so the lock keeps being renewed meanwhile.
 * A job with `trackId` makes the editor's light copy of one assembled studio
 * take instead (services/media/takePreview.ts): 4K and 60 fps takes edit from
 * a 720p copy.
 */

export interface MediaPrepareJob { recordingId: string; userId: string; trackId?: string }

const ATTEMPTS = 3;

export const mediaPrepareQueue = new Queue<MediaPrepareJob>('media-prepare', {
  redis: redisOptions(),
  settings: { lockDuration: 60_000, stalledInterval: 30_000, maxStalledCount: 5 },
});
const watch = monitorQueue(mediaPrepareQueue);

export function enqueuePrepare(data: MediaPrepareJob): Promise<unknown> {
  return mediaPrepareQueue.add(data, {
    jobId: `prepare-${data.recordingId}`,
    attempts: ATTEMPTS,
    backoff: { type: 'exponential', delay: 5000 },
    removeOnComplete: 200,
    removeOnFail: 200,
  });
}

/** One studio take's video track: its light copy for the editor. Failure leaves the original playing. */
export function enqueueTakePreview(data: Required<MediaPrepareJob>): Promise<unknown> {
  return mediaPrepareQueue.add(data, {
    jobId: `take-preview-${data.trackId}`,
    attempts: 2,
    backoff: { type: 'exponential', delay: 10_000 },
    removeOnComplete: 200,
    removeOnFail: 200,
  });
}

workOn(mediaPrepareQueue).process(2, watch(async (job) => {
  if (job.data.trackId) await prepareTakePreview(job.data.trackId);
  else await prepareRecording(job.data.recordingId);
}));

mediaPrepareQueue.on('failed', (job, err) => {
  logger.error('Media prepare job failed', { recordingId: job?.data?.recordingId, attempt: job?.attemptsMade, error: err.message });
  if (job && !job.data.trackId && job.attemptsMade >= ATTEMPTS) void prepareGaveUp(job.data.recordingId, err.message).catch(() => undefined);
});

mediaPrepareQueue.on('error', (error) => {
  logger.error('Media prepare queue error', error);
});
