import Queue from 'bull';

import type { Transcript as TranscriptResult } from '../types/services';
import { Recording, Project } from '../models/Project';
import { Transcript } from '../models/Transcript';
import { getIO } from '../services/socketService';
import { logger } from '../utils/logger';
import type { TranscriptionJob } from '../types/jobs';
import { emitToRecordingOwner } from '../services/ownerEmit';
import { notifyTranscriptReady } from '../services/notifyEvents';
import { transcribeParts } from '../services/transcriptMerge';
import { transcribeFile } from '../services/transcribeLong';
import { addAiSeconds } from '../services/usage';
import { monitorQueue } from '../services/monitoring/jobs';
import { redisOptions } from '../config/redis';
import { workOn } from '../config/processRole';
import { env } from '../config/env';

export type { TranscriptionJob } from '../types/jobs';

/**
 * Derive a human title from the opening words of a transcript — used to
 * auto-name projects that were left "Untitled". Returns null when there isn't
 * enough text to make a sensible title.
 */
function titleFromTranscript(fullText: string): string | null {
  const cleaned = (fullText || '').replace(/\s+/g, ' ').trim();
  if (cleaned.length < 8) return null;
  const words = cleaned.split(' ').slice(0, 7);
  let title = words.join(' ').replace(/[.,;:!?]+$/, '');
  if (title.length > 60) title = `${title.slice(0, 57).trimEnd()}…`;
  // Capitalize first letter for a tidy heading.
  return title.charAt(0).toUpperCase() + title.slice(1);
}


export const transcriptionQueue = new Queue('transcription', {
  redis: redisOptions(),
});
const watch = monitorQueue(transcriptionQueue);

/**
 * Takes transcribed at once per worker. The local Whisper service is one model on one machine, so
 * one at a time; a hosted provider is mostly waiting on HTTP, and one at a time made every
 * finished take queue behind the others (load test 2026-12-10, docs/LOAD_TEST.md).
 */
const CONCURRENCY = env.TRANSCRIBE_PROVIDER === 'local' ? 1 : 4;

function emitToUser(io: ReturnType<typeof getIO> | null, userId: string | undefined, event: string, data: unknown): void {
  if (!io) return;
  try {
    if (userId) {
      io.to(`user:${userId}`).emit(event, data);
    } else {
      emitToRecordingOwner(event, data);
    }
  } catch {
    /* non-critical: a UI emit must never fail the job */
  }
}

/** Track-labelled when merged from people's own tracks, the provider's labels when the words carry any, else none. */
function speakerSourceOf(t: TranscriptResult): 'tracks' | 'model' | 'none' {
  if (t.speakerSource) return t.speakerSource;
  return t.words.some((w) => w.speaker) ? 'model' : 'none';
}

workOn(transcriptionQueue).process(CONCURRENCY, watch(async (job) => {
  const { recordingId, audioPath, language, userId, parts }: TranscriptionJob = job.data;

  logger.info('Transcription job started', { jobId: job.id, recordingId });

  let io: ReturnType<typeof getIO> | null = null;
  try { io = getIO(); } catch { io = null; }

  // Long files go piece by piece (services/transcribeLong.ts): each request has its own time limit, so the job
  // has none of its own. The share done is saved for the Library and sent to the owner after every piece.
  let shown = -1;
  const progress = (share: number) => {
    const pct = Math.min(99, Math.round(share * 100));
    if (pct === shown) return;
    shown = pct;
    void job.progress(pct);
    void Recording.updateOne({ _id: recordingId, transcriptStatus: 'processing' }, { $set: { transcriptProgress: pct } }).catch(() => undefined);
    emitToUser(io, userId, 'transcript-progress', { recordingId, progress: pct, status: `Writing the transcript, ${pct}%` });
  };

  try {
    await Recording.findByIdAndUpdate(recordingId, { transcriptStatus: 'processing', transcriptProgress: 0 });

    const transcript: TranscriptResult = parts && parts.length > 0
      ? await transcribeParts(parts, language, recordingId, progress)
      : await transcribeFile(audioPath, language, recordingId, progress);

    let transcriptDoc = await Transcript.findOne({ recordingId });

    if (transcriptDoc) {
      transcriptDoc.language = transcript.language;
      transcriptDoc.languageSource = language ? 'chosen' : 'detected';
      transcriptDoc.words = transcript.words;
      transcriptDoc.fullText = transcript.fullText;
      transcriptDoc.duration = transcript.duration;
      transcriptDoc.speakerSource = speakerSourceOf(transcript);
      transcriptDoc.generatedAt = new Date();
      await transcriptDoc.save();
    } else {
      transcriptDoc = await Transcript.create({
        recordingId,
        language: transcript.language,
        languageSource: language ? 'chosen' : 'detected',
        words: transcript.words,
        fullText: transcript.fullText,
        duration: transcript.duration,
        speakerSource: speakerSourceOf(transcript),
        translations: [],
        generatedAt: new Date(),
      });
    }

    const recording = await Recording.findByIdAndUpdate(
      recordingId,
      {
        transcriptId: transcriptDoc._id,
        transcriptStatus: 'completed',
        $unset: { transcriptProgress: 1 },
        transcript: {
          language: transcript.language,
          words: transcript.words,
          fullText: transcript.fullText,
          duration: transcript.duration,
          generatedAt: new Date(),
        },
      },
      { new: true }
    );

    if (!recording) throw new Error(`Recording not found: ${recordingId}`);

    // Count the AI time against the show's owner (recording length, else the audio's).
    try {
      const owner = await Project.findById(recording.projectId).select('userId').lean<{ userId?: unknown }>();
      if (owner?.userId) await addAiSeconds(String(owner.userId), Number(recording.duration) || transcript.duration || 0);
    } catch (usageErr) {
      logger.warn('AI usage not counted', { recordingId, error: (usageErr as Error).message });
    }

    // Auto-name the parent project from the transcript when it's still untitled.
    // Repeat creators never have to name their work manually.
    try {
      const derived = titleFromTranscript(transcript.fullText);
      if (derived && recording.projectId) {
        const project = await Project.findById(recording.projectId);
        if (project && /^untitled$/i.test((project.name || '').trim())) {
          project.name = derived;
          await project.save();
          emitToUser(io, userId, 'project-renamed', {
            projectId: String(project._id),
            name: derived,
            source: 'transcript',
          });
          logger.info('Auto-named project from transcript', { projectId: String(project._id), name: derived });
        }
      }
    } catch (nameErr) {
      // Naming is best-effort — never fail transcription over it.
      logger.warn('Project auto-name skipped', { recordingId, error: (nameErr as Error).message });
    }

    emitToUser(io, userId, 'transcript-complete', {
      recordingId: String(recording._id),
      transcriptId: String(transcriptDoc._id),
      transcript: {
        id: String(transcriptDoc._id),
        recordingId: String(transcriptDoc.recordingId),
        language: transcriptDoc.language,
        words: transcriptDoc.words,
        fullText: transcriptDoc.fullText,
        duration: transcriptDoc.duration,
        translations: transcriptDoc.translations,
        generatedAt: transcriptDoc.generatedAt,
      },
      progress: 100,
      status: 'Transcription complete',
    });

    logger.info('Transcription complete', { jobId: job.id, recordingId, wordCount: transcript.words.length });
    await notifyTranscriptReady(String(recording._id), transcriptDoc.generatedAt ? new Date(transcriptDoc.generatedAt).getTime() : Date.now());

    // Tail of the cascade: word-level timings now exist, so clip candidates can
    // be detected. Imported lazily to avoid a circular queue import, and kept
    // best-effort — a detection failure must never fail the transcript itself.
    try {
      const { addClipDetectionJob } = await import('./clipDetectionQueue');
      await addClipDetectionJob(String(recording._id), userId);
    } catch (clipErr) {
      logger.warn('Clip detection could not be queued', {
        recordingId, error: (clipErr as Error).message,
      });
    }

    // Chapters come from the same words. Cheap (milliseconds), so no queue of
    // its own; a list the owner already edited is left alone.
    try {
      const { generateChaptersForRecording } = await import('../services/chapterService');
      await generateChaptersForRecording(String(recording._id));
    } catch (chapterErr) {
      logger.warn('Chapters could not be generated', { recordingId, error: (chapterErr as Error).message });
    }

    return { success: true, recordingId, wordCount: transcript.words.length };
  } catch (error) {
    logger.error('Transcription failed', { jobId: job.id, recordingId, error: (error as Error).message });

    // Another attempt follows (backoff): it reads as queued, so nobody starts a second one meanwhile.
    const last = job.attemptsMade + 1 >= (job.opts.attempts ?? 1);
    await Recording.findByIdAndUpdate(recordingId, { transcriptStatus: last ? 'error' : 'queued', $unset: { transcriptProgress: 1 } });
    emitToUser(io, userId, 'transcript-error', { recordingId, error: (error as Error).message, progress: 0 });

    throw error;
  }
}));

transcriptionQueue.on('completed', async (job) => {
  logger.debug('Transcription job completed', { jobId: job.id });
  const { QueueManagementService } = await import('../services/queueManagementService');
  await QueueManagementService.broadcastQueuePositions();
});

transcriptionQueue.on('failed', async (job, err) => {
  logger.error('Transcription job failed', { jobId: job?.id, error: err.message });
  // A job that stalled too often (its process stopped mid-way, again and again) fails without running the
  // handler's own error path: say so on the take, or it reads "processing" for ever.
  if (job && job.attemptsMade >= (job.opts.attempts ?? 1)) {
    await Recording.updateOne({ _id: job.data.recordingId, transcriptStatus: { $in: ['queued', 'processing'] } }, { $set: { transcriptStatus: 'error' }, $unset: { transcriptProgress: 1 } }).catch(() => undefined);
  }
  const { QueueManagementService } = await import('../services/queueManagementService');
  await QueueManagementService.broadcastQueuePositions();
});

transcriptionQueue.on('stalled', (job) => {
  logger.warn('Transcription job stalled', { jobId: job.id });
});

transcriptionQueue.on('active', async (job) => {
  logger.debug('Transcription job active', { jobId: job.id });
  const { QueueManagementService } = await import('../services/queueManagementService');
  await QueueManagementService.broadcastQueuePositions();
});

export async function addTranscriptionJob(
  recordingId: string,
  audioPath: string,
  language?: string,
  userId?: string,
  parts?: TranscriptionJob['parts'],
): Promise<Queue.Job<TranscriptionJob>> {
  const job = await transcriptionQueue.add(
    { recordingId, audioPath, language, userId, parts },
    // Each person is transcribed in turn, so the ceiling grows with the number of people.
    // No job-wide time limit: a long file is many short requests, each with its own (services/transcribeLong.ts).
    { attempts: 3, backoff: { type: 'exponential', delay: 10000 } }
  );

  logger.info('Transcription job queued', { jobId: job.id, recordingId });

  const { QueueManagementService } = await import('../services/queueManagementService');
  await QueueManagementService.broadcastQueuePositions();

  const position = await QueueManagementService.getTranscriptionQueuePosition(recordingId);
  if (position) {
    try {
      const io = getIO();
      const positionData = { recordingId, position, queueType: 'transcription', status: `Queued — position #${position}` };
      if (userId) {
        io.to(`user:${userId}`).emit('queue-position-update', positionData);
      } else {
        emitToRecordingOwner('queue-position-update', positionData);
      }
    } catch { /* non-critical */ }
  }

  return job;
}

export async function getTranscriptionJobStatus(jobId: string) {
  const job = await transcriptionQueue.getJob(jobId);
  if (!job) return null;

  return {
    id: job.id,
    state: await job.getState(),
    progress: job.progress(),
    data: job.data,
    result: job.returnvalue,
    failedReason: job.failedReason,
  };
}

export async function clearCompletedTranscriptionJobs(): Promise<void> {
  await transcriptionQueue.clean(1000, 'completed');
}

export async function clearFailedTranscriptionJobs(): Promise<void> {
  await transcriptionQueue.clean(1000, 'failed');
}
