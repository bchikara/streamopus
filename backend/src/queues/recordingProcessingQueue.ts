import Queue from 'bull';
import { RecordingProcessorService } from '../services/recordingProcessorService';
import { Recording } from '../models/Project';
import { logger } from '../utils/logger';
import type { RecordingProcessingJob } from '../types/jobs';
import { emitToRecordingOwner } from '../services/ownerEmit';
import { monitorQueue } from '../services/monitoring/jobs';

export type { RecordingProcessingJob } from '../types/jobs';

const REDIS_HOST = process.env.REDIS_HOST || 'localhost';
const REDIS_PORT = parseInt(process.env.REDIS_PORT || '6379');
const MAX_ATTEMPTS = 3;
const RETRY_DELAY_MS = 60_000;

export const recordingProcessingQueue = new Queue<RecordingProcessingJob>('recording-processing', {
  redis: { host: REDIS_HOST, port: REDIS_PORT },
  defaultJobOptions: {
    attempts: MAX_ATTEMPTS,
    backoff: { type: 'exponential', delay: RETRY_DELAY_MS },
    removeOnComplete: false,
    removeOnFail: false,
  },
});
const watch = monitorQueue(recordingProcessingQueue);

recordingProcessingQueue.process(watch(async (job) => {
  const { recordingId, projectId } = job.data;

  logger.info('Recording processing started', {
    jobId: job.id, recordingId, projectId, attempt: job.attemptsMade + 1,
  });

  try {
    const recording = await Recording.findById(recordingId);
    if (!recording) throw new Error(`Recording not found: ${recordingId}`);

    emitToRecordingOwner('recording-processing-progress', {
      recordingId, projectId, stage: 'starting', progress: 0,
      status: 'Starting recording processing...',
    });

    const STAGE_MESSAGES: Record<string, string> = {
      downloading: 'Downloading chunks',
      concatenating: 'Combining chunks',
      'extracting-audio': 'Extracting audio',
      create_tracks: 'Creating tracks',
      update_recording: 'Finalizing',
    };

    const result = await RecordingProcessorService.processRecording(
      recordingId,
      projectId,
      (stage, progress) => {
        const label = STAGE_MESSAGES[stage] || 'Processing';
        emitToRecordingOwner('recording-processing-progress', {
          recordingId, projectId, stage, progress,
          status: `${label}: ${progress}%`,
        });
        job.progress(progress);
      }
    );

    emitToRecordingOwner('recording-processing-complete', {
      recordingId, projectId, status: 'ready',
      tracks: result.trackIds.length, duration: result.duration,
      processingJobId: result.processingJobId,
    });

    logger.info('Recording processing complete', {
      jobId: job.id, recordingId, tracks: result.trackIds.length,
      duration: result.duration, processingJobId: result.processingJobId,
    });

    return {
      success: true, recordingId,
      tracks: result.trackIds.length,
      duration: result.duration,
      processingJobId: result.processingJobId,
    };
  } catch (error) {
    logger.error('Recording processing failed', {
      jobId: job.id, recordingId, error: (error as Error).message,
      attempt: job.attemptsMade + 1,
    });

    emitToRecordingOwner('recording-processing-error', {
      recordingId, projectId,
      error: error instanceof Error ? error.message : 'Unknown error',
      attempt: job.attemptsMade + 1, maxAttempts: MAX_ATTEMPTS,
    });

    throw error;
  }
}));

recordingProcessingQueue.on('completed', (job, result) => {
  logger.debug('Recording processing job completed', { jobId: job.id, recordingId: job.data.recordingId, result });
});

recordingProcessingQueue.on('failed', (job, err) => {
  const isMaxAttempts = job && job.attemptsMade >= (job.opts.attempts || MAX_ATTEMPTS);
  logger.error('Recording processing job failed', {
    jobId: job?.id, recordingId: job?.data.recordingId,
    attempt: job?.attemptsMade, maxAttempts: job?.opts.attempts,
    error: err.message, permanent: isMaxAttempts,
  });
});

recordingProcessingQueue.on('stalled', (job) => {
  logger.warn('Recording processing job stalled', { jobId: job.id, recordingId: job.data.recordingId });
});

export async function addRecordingProcessingJob(recordingId: string, projectId: string): Promise<void> {
  await recordingProcessingQueue.add({ recordingId, projectId });

  const waitingJobs = await recordingProcessingQueue.getWaiting();
  const queuePosition = waitingJobs.length;

  logger.info('Recording processing queued', { recordingId, projectId, queuePosition });

  emitToRecordingOwner('queue-position-update', {
    recordingId,
    position: queuePosition,
    queueType: 'recording-processing',
    status: queuePosition > 0 ? `Processing queued - Position #${queuePosition}` : 'Processing started',
  });
}

export default recordingProcessingQueue;
