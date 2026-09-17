import Queue from 'bull';

import { Clip } from '../models/Clip';
import { Track } from '../models/Track';
import { renderClip, RENDERER_VERSION } from '../services/clipRenderService';
import { R2FileManager } from '../services/r2Service';
import { getIOSafe } from '../services/socketService';
import { env } from '../config/env';
import { logger } from '../utils/logger';

import type { ClipRenderJob } from '../types/jobs';

export type { ClipRenderJob } from '../types/jobs';

/**
 * Renders a kept clip to a real 9:16 file.
 *
 * Deliberately NOT part of the post-recording cascade. Detection proposes ten
 * clips per recording and most are discarded; cutting all of them would spend
 * the expensive step on work nobody asked for. This queue is triggered by a
 * human keeping a clip, which is the first moment we know the cut is wanted.
 */

/** 9:16 is the only target today. Landscape/square are a later slice. */
const ASPECT_RATIO = '9:16';

export const clipRenderQueue = new Queue<ClipRenderJob>('clip-render', {
  redis: { host: env.REDIS_HOST, port: env.REDIS_PORT },
});

/** Best-effort UI emit — a socket failure must never fail a render. */
function emitToUser(userId: string | undefined, event: string, data: unknown): void {
  if (!userId) return;
  const io = getIOSafe();
  if (!io) return;
  try {
    io.to(`user:${userId}`).emit(event, data);
  } catch {
    // Socket.io not initialised (worker-only boot) — nothing to do.
  }
}

/**
 * Picks the track to cut from.
 *
 * Camera first: a vertical crop of a screen share is usually unreadable, while
 * a camera framing survives it. Falls back to any ready video track so a
 * screen-only recording still yields something rather than failing.
 */
async function findSourceTrack(recordingId: string) {
  const camera = await Track.findOne({
    recordingId, type: 'video', sourceType: 'camera', status: 'ready',
  }).sort({ createdAt: 1 });
  if (camera) return camera;

  return Track.findOne({ recordingId, type: 'video', status: 'ready' }).sort({ createdAt: 1 });
}

/** Attach the rendered media to the clip and tell the UI it can offer it. */
async function finalizeRenderSuccess(
  clipId: string,
  userId: string | undefined,
  bucket: string,
  rendered: { outputPath: string; size: number; durationSec: number },
  key: string,
  url: string,
): Promise<void> {
  const updated = await Clip.findByIdAndUpdate(
    clipId,
    {
      $set: {
        status: 'ready',
        s3Key: key,
        s3Bucket: bucket,
        url,
        size: rendered.size,
        aspectRatio: ASPECT_RATIO,
        rendererVersion: RENDERER_VERSION,
      },
      // A successful re-render must clear the previous failure.
      $unset: { error: '' },
    },
    { new: true },
  );

  emitToUser(userId, 'clip-render-complete', {
    clipId, url: updated?.url, size: rendered.size, aspectRatio: ASPECT_RATIO,
  });
}

/**
 * Mark a failed render — but only on the last attempt.
 *
 * An intermediate failure still has a retry coming, and showing 'error'
 * between attempts is a state the user would act on before it's true.
 */
async function handleRenderFailure(
  clipId: string,
  userId: string | undefined,
  message: string,
  isFinalAttempt: boolean,
): Promise<void> {
  if (!isFinalAttempt) return;
  await Clip.findByIdAndUpdate(clipId, { $set: { status: 'error', error: message } });
  emitToUser(userId, 'clip-render-failed', { clipId, error: message });
}

clipRenderQueue.process(async (job) => {
  const { clipId, userId, cropBias } = job.data;

  const clip = await Clip.findById(clipId);
  if (!clip) {
    logger.warn('Clip render skipped: clip missing', { jobId: job.id, clipId });
    return { success: false, reason: 'no-clip' };
  }

  const track = await findSourceTrack(String(clip.recordingId));
  if (!track?.s3Key) {
    // A clip we can't cut must not sit in 'rendering' forever.
    await Clip.findByIdAndUpdate(clipId, {
      $set: { status: 'error', error: 'No ready video track for this recording' },
    });
    emitToUser(userId, 'clip-render-failed', { clipId, error: 'No ready video track' });
    logger.warn('Clip render failed: no source track', { jobId: job.id, clipId, recordingId: String(clip.recordingId) });
    return { success: false, reason: 'no-source-track' };
  }

  let localSource: string | null = null;
  let renderedPath: string | null = null;

  try {
    emitToUser(userId, 'clip-render-progress', { clipId, status: 'downloading' });
    localSource = await R2FileManager.downloadFromR2(track.s3Key);

    emitToUser(userId, 'clip-render-progress', { clipId, status: 'cutting' });
    const rendered = await renderClip({
      sourcePath: localSource,
      startSec: clip.startSec,
      endSec: clip.endSec,
      cropBias,
    });
    renderedPath = rendered.outputPath;

    emitToUser(userId, 'clip-render-progress', { clipId, status: 'uploading' });
    const { key, url } = await R2FileManager.uploadToR2(rendered.outputPath, 'video');
    await finalizeRenderSuccess(clipId, userId, track.s3Bucket, rendered, key, url);

    logger.info('Clip render complete', {
      jobId: job.id, clipId, key, size: rendered.size,
      durationSec: Number(rendered.durationSec.toFixed(2)),
    });
    return { success: true, clipId, key, size: rendered.size };
  } catch (error) {
    const message = (error as Error).message;
    const isFinalAttempt = job.attemptsMade + 1 >= (job.opts.attempts ?? 1);
    await handleRenderFailure(clipId, userId, message, isFinalAttempt);
    logger.error('Clip render failed', {
      jobId: job.id, clipId, attempt: job.attemptsMade + 1, final: isFinalAttempt, error: message,
    });
    throw error;
  } finally {
    if (localSource) await R2FileManager.deleteTempFile(localSource);
    if (renderedPath) await R2FileManager.deleteTempFile(renderedPath);
  }
});

clipRenderQueue.on('failed', (job, err) => {
  logger.error('Clip render job failed', { jobId: job?.id, clipId: job?.data?.clipId, error: err.message });
});

clipRenderQueue.on('stalled', (job) => {
  logger.warn('Clip render job stalled', { jobId: job.id });
});

export async function addClipRenderJob(
  clipId: string,
  userId?: string,
  cropBias?: number,
): Promise<Queue.Job<ClipRenderJob>> {
  const job = await clipRenderQueue.add(
    { clipId, userId, cropBias },
    { attempts: 2, backoff: { type: 'exponential', delay: 10000 }, timeout: 600000 },
  );
  logger.info('Clip render job queued', { jobId: job.id, clipId });
  return job;
}
