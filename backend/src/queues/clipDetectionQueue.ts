import Queue from 'bull';
import { Project, Recording } from '../models/Project';
import { Transcript } from '../models/Transcript';
import { Clip } from '../models/Clip';
import Marker from '../models/Marker';
import { detectClips, DETECTOR_VERSION, type AvInput } from '../services/clipDetectionService';
import { modelForProject } from '../services/clipScore/workspaceModel';
import { clearSuperseded } from '../services/clipScore/superseded';
import { takeAvEvents } from '../services/avSignals/takeSignals';
import { parseAvWeights } from '../utils/clipAvScore';
import { getIO } from '../services/socketService';
import { env } from '../config/env';
import { logger } from '../utils/logger';
import { notifyClipsReady } from '../services/notifyEvents';
import { addPublisherRun } from './publisherQueue';

import type { ClipDetectionJob } from '../types/jobs';
import { monitorQueue } from '../services/monitoring/jobs';
import { redisOptions } from '../config/redis';
import { workOn } from '../config/processRole';
import { startAttempt, throwIfAttemptAborted } from '../services/jobAttempt';

export type { ClipDetectionJob } from '../types/jobs';

/**
 * Detects clip candidates once a recording has a transcript.
 *
 * Runs at the tail of the existing cascade (finalizeRecording -> audioExtraction
 * -> waveform -> transcription -> HERE), because word-level timestamps are the
 * detector's only input.
 *
 * Detection writes proposals only — no media is cut. Rendering is a separate,
 * later step, triggered per clip the user actually keeps.
 *
 * Sound and picture moments (laughter, loud moments, talking over each
 * other, movement) are measured here too, once per take and kept
 * (services/avSignals). That reads the take's files, so the job may run for
 * minutes on a long take the first time; it is skipped with CLIP_AV_SIGNALS
 * off and scoring falls back to the transcript when the files cannot be read.
 */

const MAX_CLIPS_PER_RECORDING = 10;
/** Room for the first sound and picture read of a long take (its own budget is at most 45 min). */
const JOB_TIMEOUT_MS = 50 * 60 * 1000;

export const clipDetectionQueue = new Queue<ClipDetectionJob>('clip-detection', {
  redis: redisOptions(),
});
const watch = monitorQueue(clipDetectionQueue);

/** Best-effort UI emit — a socket failure must never fail detection. */
function emitToUser(userId: string | undefined, event: string, data: unknown): void {
  if (!userId) return;
  try {
    getIO().to(`user:${userId}`).emit(event, data);
  } catch {
    // Socket.io not initialised (e.g. worker-only boot) — nothing to do.
  }
}

type DetectResult = { success: boolean; reason?: string; clipsCreated: number; candidates?: number };

/** One run of detection. Past the job's time limit it stops (services/jobAttempt.ts) and writes nothing. */
async function detectOnce(job: Queue.Job<ClipDetectionJob>): Promise<DetectResult> {
  const { recordingId, userId } = job.data;

  const transcript = await Transcript.findOne({ recordingId });
  if (!transcript) {
    logger.warn('Clip detection skipped: no transcript', { jobId: job.id, recordingId });
    return { success: false, reason: 'no-transcript', clipsCreated: 0 };
  }
  if (!Array.isArray(transcript.words) || transcript.words.length === 0) {
    // A transcript with full text but no word timings can't be cut on word
    // boundaries, so there is nothing safe to propose.
    logger.warn('Clip detection skipped: transcript has no word timings', { jobId: job.id, recordingId });
    return { success: false, reason: 'no-word-timings', clipsCreated: 0 };
  }

  const recording = await Recording.findById(recordingId).select('projectId tempRecordingId');
  if (!recording) {
    logger.warn('Clip detection skipped: recording missing', { jobId: job.id, recordingId });
    return { success: false, reason: 'no-recording', clipsCreated: 0 };
  }

  // Moments the host marked during the take lift the windows around them.
  const marks = recording.tempRecordingId
    ? (await Marker.find({ takeId: recording.tempRecordingId }).select('atMs').lean<Array<{ atMs: number }>>()).map((m) => m.atMs / 1000)
    : [];
  const av: AvInput | undefined = env.CLIP_AV_SIGNALS
    ? { events: await takeAvEvents(recordingId, transcript.words, transcript.duration), weights: parseAvWeights(env.CLIP_AV_WEIGHTS) }
    : undefined;
  // The workspace's learned weights (defaults until it has enough posted clips with results).
  const model = await modelForProject(recording.projectId);
  const candidates = detectClips(
    transcript.words,
    transcript.duration,
    MAX_CLIPS_PER_RECORDING,
    marks,
    av,
    model.weights,
  );

  if (candidates.length === 0) {
    logger.info('Clip detection found no candidates', {
      jobId: job.id, recordingId, duration: transcript.duration,
    });
    emitToUser(userId, 'clips-detected', { recordingId, clips: [], count: 0 });
    return { success: true, clipsCreated: 0 };
  }

  // Resolve the owner from the project so "my clips" works without a join.
  const project = await Project.findById(recording.projectId).select('userId');
  const ownerId = project?.userId;
  if (!ownerId) {
    logger.warn('Clip detection skipped: project owner unresolved', { jobId: job.id, recordingId });
    return { success: false, reason: 'no-owner', clipsCreated: 0 };
  }

  // Idempotent: the unique (recordingId, startSec, endSec, detectorVersion)
  // index means a re-run updates rather than duplicating, so this job is safe
  // to retry and safe to trigger manually.
  const ops = candidates.map((c) => ({
    updateOne: {
      filter: {
        recordingId: recording._id,
        startSec: c.startSec,
        endSec: c.endSec,
        detectorVersion: DETECTOR_VERSION,
      },
      update: {
        $set: {
          transcript: c.transcript,
          title: c.title,
          score: c.score,
          signals: c.signals,
          hostMarked: c.hostMarked,
          reasons: c.reasons,
          ...(c.markSec !== undefined ? { markSec: c.markSec } : {}),
        },
        $setOnInsert: {
          recordingId: recording._id,
          projectId: recording.projectId,
          userId: ownerId,
          startSec: c.startSec,
          endSec: c.endSec,
          detectorVersion: DETECTOR_VERSION,
          status: 'suggested',
        },
      },
      upsert: true,
    },
  }));

  // A run that timed out leaves the clips to the retry (a later write would undo the retry's newer rows).
  throwIfAttemptAborted();
  const result = await Clip.bulkWrite(ops, { ordered: false });
  const created = result.upsertedCount ?? 0;
  // A re-run with a newer detector replaces the older version's untouched suggestions instead of listing both.
  const cleared = await clearSuperseded(recording._id);

  logger.info('Clip detection complete', {
    jobId: job.id,
    recordingId,
    candidates: candidates.length,
    created,
    updated: result.modifiedCount ?? 0,
    cleared,
    learnedFrom: model.basis,
    topScore: candidates[0]?.score,
  });

  emitToUser(userId, 'clips-detected', {
    recordingId,
    count: candidates.length,
    clips: candidates.map((c) => ({
      startSec: c.startSec,
      endSec: c.endSec,
      title: c.title,
      score: c.score,
      hostMarked: c.hostMarked,
      reasons: c.reasons,
    })),
  });

  await notifyClipsReady(String(recording._id), candidates.length, DETECTOR_VERSION);
  // The Publisher drafts posts from these clips when it is on for the workspace (it checks).
  await addPublisherRun(String(recording._id)).catch((e: Error) => logger.warn('Publisher run not queued', { recordingId, error: e.message }));
  return { success: true, clipsCreated: created, candidates: candidates.length };
}

workOn(clipDetectionQueue).process(watch(async (job) => {
  const attempt = startAttempt(job);
  return attempt.run(() => detectOnce(job));
}));

clipDetectionQueue.on('failed', (job, err) => {
  logger.error('Clip detection job failed', {
    jobId: job?.id,
    recordingId: job?.data?.recordingId,
    error: err.message,
  });
});

clipDetectionQueue.on('stalled', (job) => {
  logger.warn('Clip detection job stalled', { jobId: job.id });
});

export async function addClipDetectionJob(
  recordingId: string,
  userId?: string,
): Promise<Queue.Job<ClipDetectionJob>> {
  const job = await clipDetectionQueue.add(
    { recordingId, userId },
    { attempts: 2, backoff: { type: 'exponential', delay: 5000 }, timeout: JOB_TIMEOUT_MS },
  );
  logger.info('Clip detection job queued', { jobId: job.id, recordingId });
  return job;
}
