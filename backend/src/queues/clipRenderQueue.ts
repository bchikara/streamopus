import Queue from 'bull';

import { Clip, type IClip, type IClipRender } from '../models/Clip';
import { effectiveClip, type EffectiveClip } from '../services/clipAdjustService';
import { aspectsFor, primaryRender, renderMatches, rendersOf } from '../services/clipFormatService';
import { renderClip, RENDERER_VERSION } from '../services/clipRenderService';
import { findClipSourceTrack } from '../services/clipSource';
import { R2FileManager, deleteObject } from '../services/r2Service';
import { getIOSafe } from '../services/socketService';
import { env } from '../config/env';
import { logger } from '../utils/logger';

import type { ClipRenderJob } from '../types/jobs';

export type { ClipRenderJob } from '../types/jobs';

/**
 * Renders a kept clip to a real file in every shape its platforms need
 * (utils/platformFormats; 9:16 alone when none were chosen). A shape already
 * made with the current start, end and crop is kept, not cut again.
 *
 * Deliberately NOT part of the post-recording cascade. Detection proposes ten
 * clips per recording and most are discarded; cutting all of them would spend
 * the expensive step on work nobody asked for. This queue is triggered by a
 * human keeping a clip, which is the first moment we know the cut is wanted.
 */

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
 * Attach the made files to the clip and tell the UI it can offer them. The old
 * single-file fields mirror the main file (9:16 when made) so older readers work.
 */
async function finalizeRenderSuccess(
  clipId: string,
  userId: string | undefined,
  bucket: string,
  renders: IClipRender[],
): Promise<void> {
  const main = primaryRender(renders);
  if (!main) throw new Error('No file was made for this clip');
  const updated = await Clip.findByIdAndUpdate(
    clipId,
    {
      $set: {
        status: 'ready',
        renders,
        s3Key: main.s3Key,
        s3Bucket: bucket,
        url: main.url,
        size: main.size,
        aspectRatio: main.aspect,
        rendererVersion: RENDERER_VERSION,
        // What the main file was cut with, so the sheet can tell when it is out of date.
        rendered: { startSec: main.startSec, endSec: main.endSec, cropBias: main.cropBias },
      },
      // A successful re-render must clear the previous failure.
      $unset: { error: '' },
    },
    { new: true },
  );

  emitToUser(userId, 'clip-render-complete', {
    clipId, url: updated?.url, size: main.size, aspectRatio: main.aspect, aspects: renders.map((r) => r.aspect),
  });
}

/**
 * Cuts every shape the clip needs from one downloaded source, keeping files
 * already made with the same values. `made` collects temp files and new keys, for cleanup.
 */
async function renderAllShapes(
  clip: IClip, sourcePath: string, cut: EffectiveClip, made: { paths: string[]; keys: string[] },
): Promise<IClipRender[]> {
  const existing = rendersOf(clip);
  const renders: IClipRender[] = [];
  for (const aspect of aspectsFor(clip)) {
    const old = existing.find((r) => r.aspect === aspect);
    if (old && renderMatches(old, cut) && old.rendererVersion === RENDERER_VERSION) { renders.push(old); continue; }
    const rendered = await renderClip({ sourcePath, startSec: cut.startSec, endSec: cut.endSec, cropBias: cut.cropBias, aspect });
    made.paths.push(rendered.outputPath);
    const { key, url } = await R2FileManager.uploadToR2(rendered.outputPath, 'video');
    made.keys.push(key);
    renders.push({
      aspect, s3Key: key, url, size: rendered.size, width: rendered.width, height: rendered.height,
      startSec: cut.startSec, endSec: cut.endSec, cropBias: cut.cropBias, rendererVersion: RENDERER_VERSION,
    });
  }
  return renders;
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
  const { clipId, userId } = job.data;

  const clip = await Clip.findById(clipId);
  if (!clip) {
    logger.warn('Clip render skipped: clip missing', { jobId: job.id, clipId });
    return { success: false, reason: 'no-clip' };
  }

  const track = await findClipSourceTrack(String(clip.recordingId));
  if (!track?.s3Key) {
    // A clip we can't cut must not sit in 'rendering' forever.
    await Clip.findByIdAndUpdate(clipId, {
      $set: { status: 'error', error: 'No ready video track for this recording' },
    });
    emitToUser(userId, 'clip-render-failed', { clipId, error: 'No ready video track' });
    logger.warn('Clip render failed: no source track', { jobId: job.id, clipId, recordingId: String(clip.recordingId) });
    return { success: false, reason: 'no-source-track' };
  }

  // The person's adjusted start, end and crop when they set them, else the
  // suggestion. Read from the clip at run time, so a retry cuts the saved values.
  const cut = effectiveClip(clip);
  const previousKeys = rendersOf(clip).map((r) => r.s3Key);

  let localSource: string | null = null;
  const made = { paths: [] as string[], keys: [] as string[] };

  try {
    emitToUser(userId, 'clip-render-progress', { clipId, status: 'downloading' });
    localSource = await R2FileManager.downloadFromR2(track.s3Key);

    emitToUser(userId, 'clip-render-progress', { clipId, status: 'cutting' });
    const renders = await renderAllShapes(clip, localSource, cut, made);
    await finalizeRenderSuccess(clipId, userId, track.s3Bucket, renders);
    // Made again after an adjustment, or a shape no longer chosen: the earlier files are no longer reachable.
    const keep = new Set(renders.map((r) => r.s3Key));
    for (const key of previousKeys) if (!keep.has(key)) await deleteObject(key);

    logger.info('Clip render complete', {
      jobId: job.id, clipId, aspects: renders.map((r) => r.aspect),
      startSec: cut.startSec, endSec: cut.endSec, cropBias: cut.cropBias,
    });
    return { success: true, clipId, keys: renders.map((r) => r.s3Key) };
  } catch (error) {
    const message = (error as Error).message;
    // Shapes uploaded before a later one failed are not attached to the clip; a retry makes them again.
    for (const key of made.keys) await deleteObject(key);
    const isFinalAttempt = job.attemptsMade + 1 >= (job.opts.attempts ?? 1);
    await handleRenderFailure(clipId, userId, message, isFinalAttempt);
    logger.error('Clip render failed', {
      jobId: job.id, clipId, attempt: job.attemptsMade + 1, final: isFinalAttempt, error: message,
    });
    throw error;
  } finally {
    if (localSource) await R2FileManager.deleteTempFile(localSource);
    for (const temp of made.paths) await R2FileManager.deleteTempFile(temp);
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
): Promise<Queue.Job<ClipRenderJob>> {
  const job = await clipRenderQueue.add(
    { clipId, userId },
    { attempts: 2, backoff: { type: 'exponential', delay: 10000 }, timeout: 600000 },
  );
  logger.info('Clip render job queued', { jobId: job.id, clipId });
  return job;
}
