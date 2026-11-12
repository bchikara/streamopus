import Queue from 'bull';
import mongoose from 'mongoose';

import { Chunk, IChunk } from '../models/Chunk';
import { Recording, Project } from '../models/Project';
import Session from '../models/Session';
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

    // Resolve the studio (projectId) robustly. The client-supplied projectId
    // comes from ephemeral state and is often missing/invalid on refresh,
    // direct-join, or starting a scheduled session — which would orphan the
    // recording. The session is the source of truth: fall back to its projectId.
    let resolvedProjectId: mongoose.Types.ObjectId | null =
      projectId && mongoose.Types.ObjectId.isValid(projectId) ? new mongoose.Types.ObjectId(projectId) : null;
    if (!resolvedProjectId) {
      const sess = await Session.findById(sessionId).select('projectId').lean();
      const sp = (sess as { projectId?: unknown } | null)?.projectId;
      if (sp && mongoose.Types.ObjectId.isValid(String(sp))) {
        resolvedProjectId = new mongoose.Types.ObjectId(String(sp));
        logger.info('Recording projectId resolved from session', { sessionId, projectId: String(resolvedProjectId) });
      } else {
        logger.warn('Could not resolve projectId for recording (no client value, session has none)', { sessionId, tempRecordingId });
      }
    }

    // Fail loudly rather than mint a random ObjectId (new ObjectId(undefined)),
    // which would orphan the recording under a project that does not exist.
    if (!resolvedProjectId) {
      io.to(`studio:${sessionId}`).emit('recording-finalization-failed', {
        tempRecordingId,
        error: 'Recording could not be linked to a studio (no projectId on client or session).',
      });
      throw new Error(`Cannot finalize recording ${tempRecordingId}: no resolvable projectId for session ${sessionId}`);
    }

    // Upsert, not insert: a retried job finds the Recording its earlier attempt
    // made, instead of failing on the unique (projectId, tempRecordingId) index.
    const recording = await Recording.findOneAndUpdate(
      { projectId: resolvedProjectId, tempRecordingId },
      {
        $setOnInsert: {
          projectId: resolvedProjectId,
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
        },
      },
      { upsert: true, new: true },
    );
    if (!recording) throw new Error(`Could not create recording ${tempRecordingId}`);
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

    // Use the resolved projectId (may have come from the session) and link the
    // recording into the studio. If the studio truly can't be found, don't abort
    // finalization — the recording is already saved with its projectId/sessionId
    // and will still surface; just log it.
    if (resolvedProjectId) {
      const project = await Project.findById(resolvedProjectId);
      if (project) {
        project.recordings.push(recording._id as mongoose.Types.ObjectId);
        await project.save();
      } else {
        logger.warn('Studio not found while linking recording — recording kept', { projectId: String(resolvedProjectId), recordingId });
      }
    } else {
      logger.warn('No projectId resolved — recording saved but not linked to a studio', { recordingId, sessionId });
    }

    io.to(`studio:${sessionId}`).emit('recording-finalization-progress', {
      tempRecordingId, stage: 'queuing-processing', progress: 90,
      message: 'Queuing for processing', recordingId,
    });

    await addRecordingProcessingJob(recordingId, String(resolvedProjectId ?? projectId));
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
