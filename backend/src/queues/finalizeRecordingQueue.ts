import Queue from 'bull';
import mongoose from 'mongoose';

import { Chunk, IChunk } from '../models/Chunk';
import { Recording, Project } from '../models/Project';
import { getIO } from '../services/socketService';
import { logger } from '../utils/logger';
import { addRecordingProcessingJob } from './recordingProcessingQueue';
import { getChunkCount, clearRecordingTracking } from './chunkUploadQueue';
import type { FinalizeRecordingJob } from '../types/jobs';

export type { FinalizeRecordingJob } from '../types/jobs';

const REDIS_HOST = process.env.REDIS_HOST || 'localhost';
const REDIS_PORT = parseInt(process.env.REDIS_PORT || '6379');
const MAX_CHUNK_WAIT_RETRIES = 30;
// Chunk count must be stable for this many consecutive queries before proceeding
// (distributed recordings have chunks arriving from multiple participants)
const STABLE_COUNT_THRESHOLD = 3;

export const finalizeRecordingQueue = new Queue('finalize-recording', {
  redis: { host: REDIS_HOST, port: REDIS_PORT },
  defaultJobOptions: {
    attempts: 3,
    backoff: { type: 'exponential', delay: 5000 },
    removeOnComplete: false,
    removeOnFail: false,
  },
});


finalizeRecordingQueue.process('finalize', async (job) => {
  const { tempRecordingId, sessionId, projectId, duration, name, expectedChunkCount } = job.data;

  logger.info('Recording finalization started', { jobId: job.id, tempRecordingId, sessionId });

  const io = getIO();

  try {
    io.to(`studio:${sessionId}`).emit('recording-finalization-progress', {
      tempRecordingId, stage: 'waiting-for-chunks', progress: 0, message: 'Waiting for chunks to upload',
    });

    let chunks: IChunk[] = [];
    let retries = 0;
    let previousChunkCount = 0;
    let stableCountRetries = 0;

    const queryChunks = () => Chunk.find({
      tempRecordingId,
      sessionId: new mongoose.Types.ObjectId(sessionId),
      recordingId: null,
      uploadStatus: 'completed',
    }).sort({ chunkIndex: 1 });

    while (retries < MAX_CHUNK_WAIT_RETRIES) {
      chunks = await queryChunks();
      const count = chunks.length;
      const trackedCount = await getChunkCount(tempRecordingId);

      logger.debug('Chunk wait poll', { jobId: job.id, attempt: retries + 1, found: count, tracked: trackedCount });

      if (count > 0) {
        if (expectedChunkCount && count < expectedChunkCount) {
          previousChunkCount = count;
          stableCountRetries = 0;
        } else if (!expectedChunkCount) {
          if (count === previousChunkCount && previousChunkCount > 0) {
            stableCountRetries++;
            if (stableCountRetries >= STABLE_COUNT_THRESHOLD) break;
          } else {
            previousChunkCount = count;
            stableCountRetries = 0;
          }
        } else {
          break;
        }
      }

      const progress = Math.min(90, (retries / MAX_CHUNK_WAIT_RETRIES) * 90);
      io.to(`studio:${sessionId}`).emit('recording-finalization-progress', {
        tempRecordingId, stage: 'waiting-for-chunks', progress,
        message: `Waiting for chunks (${count} found, attempt ${retries + 1}/${MAX_CHUNK_WAIT_RETRIES})`,
      });

      const delay = Math.min(10000, 1000 * Math.pow(2, retries));
      await new Promise(resolve => setTimeout(resolve, delay));
      retries++;
    }

    if (chunks.length === 0) {
      io.to(`studio:${sessionId}`).emit('recording-finalization-failed', { tempRecordingId, error: 'No chunks found' });
      throw new Error(`No chunks found for recording after ${MAX_CHUNK_WAIT_RETRIES} retries`);
    }

    logger.info('Chunks ready for finalization', { jobId: job.id, tempRecordingId, chunkCount: chunks.length });

    if (expectedChunkCount && chunks.length !== expectedChunkCount) {
      logger.warn('Chunk count mismatch', { expected: expectedChunkCount, actual: chunks.length });
    }

    io.to(`studio:${sessionId}`).emit('recording-finalization-progress', {
      tempRecordingId, stage: 'creating-recording', progress: 30,
      message: `Found ${chunks.length} chunks, creating recording`,
    });

    const recording = new Recording({
      projectId: new mongoose.Types.ObjectId(projectId),
      sessionId: new mongoose.Types.ObjectId(sessionId),
      tempRecordingId,
      name,
      duration: Math.floor(duration / 1000),
      status: 'processing',
      transcriptStatus: 'pending',
      tracks: [],
      trackIds: [],
      participants: [],
      recordingStartedAt: new Date(Date.now() - duration),
      recordingEndedAt: new Date(),
    });

    await recording.save();
    const recordingId = String(recording._id);

    io.to(`studio:${sessionId}`).emit('recording-finalization-progress', {
      tempRecordingId, stage: 'linking-chunks', progress: 50,
      message: 'Linking chunks to recording', recordingId,
    });

    const linkResult = await Chunk.updateMany(
      { tempRecordingId, sessionId: new mongoose.Types.ObjectId(sessionId), recordingId: null },
      { $set: { recordingId: recording._id } }
    );

    if (linkResult.modifiedCount === 0) {
      logger.warn('No chunks linked — may have been linked already', { tempRecordingId });
    }

    io.to(`studio:${sessionId}`).emit('recording-finalization-progress', {
      tempRecordingId, stage: 'adding-to-project', progress: 70,
      message: 'Adding recording to project', recordingId,
    });

    const project = await Project.findById(projectId);
    if (!project) throw new Error(`Project ${projectId} not found`);

    project.recordings.push(recording._id as mongoose.Types.ObjectId);
    await project.save();

    io.to(`studio:${sessionId}`).emit('recording-finalization-progress', {
      tempRecordingId, stage: 'queuing-processing', progress: 90,
      message: 'Queuing for processing', recordingId,
    });

    await addRecordingProcessingJob(recordingId, projectId.toString());
    await clearRecordingTracking(tempRecordingId);

    io.to(`studio:${sessionId}`).emit('recording-finalization-complete', {
      tempRecordingId, recordingId, chunksLinked: linkResult.modifiedCount,
    });

    logger.info('Recording finalization complete', { jobId: job.id, recordingId, chunksLinked: linkResult.modifiedCount });

    return { recordingId, chunksLinked: linkResult.modifiedCount, chunkCount: chunks.length };
  } catch (error) {
    logger.error('Recording finalization failed', { jobId: job.id, tempRecordingId, error: (error as Error).message });
    io.to(`studio:${sessionId}`).emit('recording-finalization-failed', {
      tempRecordingId, error: (error as Error).message,
    });
    throw error;
  }
});

export async function addFinalizeRecordingJob(data: FinalizeRecordingJob): Promise<void> {
  await finalizeRecordingQueue.add('finalize', data, {
    jobId: `finalize-${data.tempRecordingId}`,
  });
  logger.info('Recording finalization queued', { tempRecordingId: data.tempRecordingId });
}

finalizeRecordingQueue.on('failed', (job, err) => {
  logger.error('Finalize recording job failed', { jobId: job?.id, error: err.message });
});

finalizeRecordingQueue.on('completed', (job, result) => {
  logger.debug('Finalize recording job completed', { jobId: job.id, result });
});
