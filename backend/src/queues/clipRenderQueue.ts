import Queue from 'bull';

import { Clip, type IClip, type IClipRender } from '../models/Clip';
import { effectiveClip, type EffectiveClip } from '../services/clipAdjustService';
import { aspectsFor, primaryRender, renderMatches, rendersOf, targetsOf } from '../services/clipFormatService';
import { captionWordsFor, writeBadgeFile, writeCaptionFile } from '../services/clipCaptionFile';
import { clipWatermarked } from '../services/whiteLabel/badge';
import type { CaptionWordIn } from '../utils/clipCaptions';
import { renderClip, renderTimeoutMs, RENDERER_VERSION, type RenderedClip } from '../services/clipRenderService';
import { cameraFiles, renderSplit, splitFor } from '../services/clipSplitRender';
import { followPlanFor, type FollowPlan } from '../services/clipFollowPlan';
import { clipFrameKeysFor, frameSamples, type FrameSamples } from '../services/clipAutoFrame/plan';
import type { FrameKey } from '../utils/autoFrame';
import { probeMedia } from '../services/media/probe';
import { clipKeys, type CropKey } from '../utils/clipFollow';
import { FOLLOW_ASPECTS, type AspectId } from '../utils/platformFormats';
import { findClipSourceTrack } from '../services/clipSource';
import { clipBrandKit, prepareExtras, shapeExtras, type ExtrasPrep } from '../services/clipExtrasPrep';
import { renderAudiogramShapes } from '../services/audiogramShapes';
import { R2FileManager, deleteObject } from '../services/r2Service';
import { getIOSafe } from '../services/socketService';
import { env } from '../config/env';
import { logger } from '../utils/logger';
import { track } from '../services/analytics/track';

import type { ClipRenderJob } from '../types/jobs';
import { monitorQueue } from '../services/monitoring/jobs';
import { step } from '../services/monitoring/context';
import { clipFinished } from '../services/publisher/clipEvents';
import { redisOptions } from '../config/redis';
import { workOn } from '../config/processRole';
import { startAttempt, type JobAttempt } from '../services/jobAttempt';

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
  redis: redisOptions(),
});
const watch = monitorQueue(clipRenderQueue);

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
 * Written only while `token` is still the clip's render run; false when it is not
 * (the run timed out and a retry, or a newer render, owns the clip now).
 */
async function finalizeRenderSuccess(
  clipId: string,
  userId: string | undefined,
  bucket: string,
  renders: IClipRender[],
  token: string,
): Promise<boolean> {
  const main = primaryRender(renders);
  if (!main) throw new Error('No file was made for this clip');
  const updated = await Clip.findOneAndUpdate(
    { _id: clipId, renderAttempt: token },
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
      $unset: { error: '', renderProgress: '' },
    },
    { new: true },
  );
  if (!updated) return false;

  track(userId, 'clip_rendered', { formats: renders.length }, { dedupeKey: clipId });
  emitToUser(userId, 'clip-render-complete', {
    clipId, url: updated?.url, size: main.size, aspectRatio: main.aspect, aspects: renders.map((r) => r.aspect),
  });
  // The Publisher's approved drafts of this clip can go into the queue now.
  await clipFinished(clipId, true).catch((e: Error) => logger.warn('Clip-ready listener failed', { clipId, error: e.message }));
  return true;
}

/** How often the share done is written to the clip for the sheet to show. */
const PROGRESS_EVERY_MS = 2000;

/** Writes how far the render is (0..1) to the clip and the job, at most every PROGRESS_EVERY_MS. */
function progressWriter(job: Queue.Job<ClipRenderJob>, clipId: string, userId: string | undefined, attempt: JobAttempt): (fraction: number) => void {
  let last = 0;
  return (fraction) => {
    if (!attempt.current() || (Date.now() - last < PROGRESS_EVERY_MS && fraction < 1)) return;
    last = Date.now();
    const value = Math.round(Math.min(1, Math.max(0, fraction)) * 100) / 100;
    void Clip.updateOne({ _id: clipId, status: 'rendering', renderAttempt: attempt.token }, { $set: { renderProgress: value } }).catch(() => undefined);
    void job.progress(Math.round(value * 100)).catch(() => undefined);
    emitToUser(userId, 'clip-render-progress', { clipId, status: 'cutting', progress: value });
  };
}

/** The crop keys of one shape of this cut, CLIP seconds; empty for the fixed crop. */
function followFor(aspect: AspectId, cut: EffectiveClip, plan: FollowPlan, size: { w: number; h: number }): CropKey[] {
  if (!cut.follow || plan.from === 'none' || !FOLLOW_ASPECTS.includes(aspect)) return [];
  return clipKeys(plan.keysFor(aspect, size.w, size.h), cut.startSec, cut.endSec);
}

/** Auto-frame faces for one shape, CLIP seconds; empty when it is off, the shape is wide or no face was found (then Follow or the fixed crop). */
function framingFor(aspect: AspectId, cut: EffectiveClip, ctx: Pick<ShapeContext, 'faces' | 'plan' | 'size'>): FrameKey[] {
  if (!cut.autoFrame || !ctx.faces || !FOLLOW_ASPECTS.includes(aspect)) return [];
  return clipFrameKeysFor(ctx.faces, aspect, ctx.size, ctx.plan.speakers ?? null, cut);
}

/** The face samples for Auto-frame faces when it is on; null when off or when looking failed (the clip is still made). */
async function facesFor(clip: IClip, track: SourceTrack, cut: EffectiveClip, localPath: string, size: { w: number; h: number }): Promise<FrameSamples | null> {
  if (!cut.autoFrame) return null;
  try {
    return await frameSamples(String(clip._id), clip.autoFrameCache, track, cut, { localPath, size });
  } catch (error) {
    logger.warn('Auto-frame faces skipped for this render', { clipId: String(clip._id), error: (error as Error).message });
    return null;
  }
}

interface ShapeContext {
  sourcePath: string; cut: EffectiveClip; plan: FollowPlan; size: { w: number; h: number }; onProgress: (f: number) => void;
  /** Face samples for Auto-frame faces; null when it is off. */
  faces: FrameSamples | null;
  /** The take's words when captions or auto-zoom are on (services/clipCaptionFile), else empty. */
  words: CaptionWordIn[];
  /** The extras' inputs (services/clipExtrasPrep.ts); null when the clip has none. */
  extras: ExtrasPrep | null;
  /** Each person's camera file once downloaded (track id -> local path), for split screens. */
  cams: Map<string, string>;
  /** The workspace brand kit's accent for the spoken word (utils/clipCaptions brandedPreset); null: Cue's lime. */
  accent: string | null;
  /** The trial's "Made with Cue" label on every shape (utils/clipBadge.ts); false once the show's payer pays. */
  badge: boolean;
}

/** One shape as a two-speaker split screen when it can be (clipSplitRender.ts); null: make it the usual way. */
async function splitShape(aspect: AspectId, ctx: ShapeContext, ass: string[], made: { paths: string[]; keys: string[] }, onProgress: (f: number) => void): Promise<RenderedClip | null> {
  const src = splitFor(aspect, ctx.cut, ctx.plan.speakers?.talks, ctx.plan.cameras);
  if (!src) return null;
  const files = await cameraFiles(src, made, ctx.cams);
  if (!files) return null;
  return renderSplit({ programPath: ctx.sourcePath, topPath: files.top, bottomPath: files.bottom, src, startSec: ctx.cut.startSec, endSec: ctx.cut.endSec, aspect, assPaths: ass, onProgress });
}

/** One shape cut from the downloaded source: split screen when it applies, else crop / follow / auto-frame. */
async function cutShape(clip: IClip, aspect: AspectId, ctx: ShapeContext, made: { paths: string[]; keys: string[] }, onProgress: (f: number) => void): Promise<{ rendered: RenderedClip; keys: CropKey[]; frameKeys: FrameKey[]; split: boolean }> {
  const { cut } = ctx;
  const captionsPath = cut.captions === 'off' ? null : writeCaptionFile(ctx.words, cut, aspect, targetsOf(clip), ctx.accent);
  if (captionsPath) made.paths.push(captionsPath);
  const extras = ctx.extras ? shapeExtras(ctx.extras, cut, aspect, ctx.words, made) : null;
  const badgePath = ctx.badge ? writeBadgeFile(aspect, cut.endSec - cut.startSec) : null;
  if (badgePath) made.paths.push(badgePath);
  if (!extras?.logo) {
    const ass = [captionsPath, extras?.cardsPath, badgePath].filter((f): f is string => Boolean(f));
    const split = await splitShape(aspect, ctx, ass, made, onProgress);
    if (split) return { rendered: split, keys: [], frameKeys: [], split: true };
  }
  const frameKeys = framingFor(aspect, cut, ctx);
  const keys = frameKeys.length ? [] : followFor(aspect, cut, ctx.plan, ctx.size);
  const rendered = await renderClip({
    sourcePath: ctx.sourcePath, startSec: cut.startSec, endSec: cut.endSec, cropBias: cut.cropBias, aspect,
    followKeys: keys, frameKeys, ...(captionsPath ? { captionsPath } : {}), ...(badgePath ? { badgePath } : {}), ...(extras ? { extras } : {}), onProgress,
  });
  return { rendered, keys, frameKeys, split: false };
}

/**
 * Cuts every shape the clip needs from one downloaded source, keeping files
 * already made with the same values. `made` collects temp files and new keys, for cleanup.
 */
async function renderAllShapes(clip: IClip, ctx: ShapeContext, made: { paths: string[]; keys: string[] }): Promise<IClipRender[]> {
  const { cut } = ctx;
  const existing = rendersOf(clip);
  const renders: IClipRender[] = [];
  const shapes = aspectsFor(clip);
  for (const [i, aspect] of shapes.entries()) {
    const old = existing.find((r) => r.aspect === aspect);
    const wantsSplit = Boolean(splitFor(aspect, cut, ctx.plan.speakers?.talks, ctx.plan.cameras));
    if (old && renderMatches(old, cut) && old.rendererVersion === RENDERER_VERSION && (old.layout === 'split') === wantsSplit && Boolean(old.badge) === ctx.badge) { renders.push(old); continue; }
    const { rendered, keys, frameKeys, split } = await cutShape(clip, aspect, ctx, made, (f) => ctx.onProgress((i + f) / shapes.length));
    made.paths.push(rendered.outputPath);
    const { key, url } = await R2FileManager.uploadToR2(rendered.outputPath, 'video');
    made.keys.push(key);
    renders.push({
      aspect, s3Key: key, url, size: rendered.size, width: rendered.width, height: rendered.height,
      startSec: cut.startSec, endSec: cut.endSec, cropBias: cut.cropBias, rendererVersion: RENDERER_VERSION, captions: cut.captions,
      ...(cut.extrasKey ? { extras: cut.extrasKey } : {}), ...(split ? { layout: 'split' as const } : {}), ...(ctx.badge ? { badge: true } : {}),
      ...(FOLLOW_ASPECTS.includes(aspect) ? { follow: cut.follow, followKeys: keys, autoFrame: cut.autoFrame, ...(frameKeys.length ? { frameKeys } : {}) } : {}),
    });
  }
  return renders;
}

type SourceTrack = NonNullable<Awaited<ReturnType<typeof findClipSourceTrack>>>;

/** A video clip: pulls the take's picture once and cuts every shape from it. The download joins `made` for cleanup. */
async function videoRenders(
  clip: IClip, track: SourceTrack, cut: EffectiveClip, made: { paths: string[]; keys: string[] },
  onProgress: (f: number) => void, started: () => void,
): Promise<{ renders: IClipRender[]; plan: FollowPlan }> {
  const localSource = await R2FileManager.downloadFromR2(track.s3Key);
  made.paths.push(localSource);
  started();
  const needWords = cut.captions !== 'off' || Boolean(cut.extras.zoom);
  const [plan, size, words, extras, accent, badge] = await Promise.all([
    followPlanFor(track), sourceSize(localSource, track),
    needWords ? captionWordsFor(String(clip.recordingId)) : Promise.resolve([]),
    prepareExtras(clip, cut, localSource, made),
    cut.captions !== 'off' ? clipBrandKit(String(clip.userId)).then((k) => k.accent) : Promise.resolve(null),
    clipWatermarked(clip.projectId, clip.userId),
  ]);
  const faces = await facesFor(clip, track, cut, localSource, size);
  return { renders: await renderAllShapes(clip, { sourcePath: localSource, cut, plan, size, words, extras, onProgress, faces, cams: new Map(), accent, badge }, made), plan };
}

/** The source picture's size as shown, for the crop's width; the track's stored size when probing fails. */
async function sourceSize(localPath: string, track: { width?: number; height?: number }): Promise<{ w: number; h: number }> {
  const probed = await probeMedia(localPath);
  if (probed.ok && probed.probe.width && probed.probe.height) return { w: probed.probe.width, h: probed.probe.height };
  return { w: track.width ?? 0, h: track.height ?? 0 };
}

/** Cuts every file a clip needs: a video clip from its take's picture, an audiogram from the take's sound. */
export type MakeClipFiles = (
  clip: IClip, track: SourceTrack | null, cut: EffectiveClip, made: { paths: string[]; keys: string[] },
  onProgress: (f: number) => void, started: () => void,
) => Promise<{ renders: IClipRender[]; plan: FollowPlan | null }>;

const makeClipFiles: MakeClipFiles = async (clip, track, cut, made, onProgress, started) => {
  if (track?.s3Key) return videoRenders(clip, track, cut, made, onProgress, started);
  started();
  return { renders: await renderAudiogramShapes(clip, cut, made, onProgress), plan: null };
};

/**
 * Mark a failed render. Called for the last attempt only (an intermediate
 * failure still has a retry coming, and showing 'error' between attempts is a
 * state the user would act on before it's true), and written only while that
 * attempt is still the clip's render run.
 */
async function handleRenderFailure(clipId: string, userId: string | undefined, message: string, token: string): Promise<void> {
  const res = await Clip.updateOne({ _id: clipId, renderAttempt: token }, { $set: { status: 'error', error: message }, $unset: { renderProgress: '' } });
  if (!res.matchedCount) return;
  emitToUser(userId, 'clip-render-failed', { clipId, error: message });
  await clipFinished(clipId, false, message).catch((e: Error) => logger.warn('Clip-failed listener failed', { clipId, error: e.message }));
}

type RenderResult = { success: boolean; reason?: string; clipId?: string; keys?: string[] };

/** Cuts the files and attaches them, when this run still owns the clip. `made` collects temp files and new keys. */
async function cutAndAttach(
  job: Queue.Job<ClipRenderJob>, attempt: JobAttempt, make: MakeClipFiles,
  clip: IClip, track: SourceTrack | null, made: { paths: string[]; keys: string[] },
): Promise<RenderResult> {
  const { clipId, userId } = job.data;
  // The person's adjusted start, end and crop when they set them, else the
  // suggestion. Read from the clip at run time, so a retry cuts the saved values.
  const cut = effectiveClip(clip);
  const previousKeys = rendersOf(clip).map((r) => r.s3Key);
  emitToUser(userId, 'clip-render-progress', { clipId, status: 'downloading' });
  const started = () => emitToUser(userId, 'clip-render-progress', { clipId, status: 'cutting' });
  const { renders, plan } = await make(clip, track, cut, made, progressWriter(job, clipId, userId, attempt), started);
  const won = attempt.current() && await finalizeRenderSuccess(clipId, userId, track?.s3Bucket ?? env.R2_BUCKET_NAME, renders, attempt.token);
  if (!won) {
    // A run that timed out (or was replaced by a newer render) never touches the clip: its files go.
    for (const key of made.keys) await deleteObject(key);
    logger.warn('Clip render result dropped: a newer run owns the clip', { jobId: job.id, clipId, attempt: attempt.number });
    return { success: false, reason: 'superseded' };
  }
  // Made again after an adjustment, or a shape no longer chosen: the earlier files are no longer reachable.
  const keep = new Set(renders.map((r) => r.s3Key));
  for (const key of previousKeys) if (!keep.has(key)) await deleteObject(key);

  logger.info('Clip render complete', {
    jobId: job.id, clipId, aspects: renders.map((r) => r.aspect),
    startSec: cut.startSec, endSec: cut.endSec, cropBias: cut.cropBias, kind: track ? 'video' : 'audiogram', follow: cut.follow && plan ? plan.from : 'off', autoFrame: cut.autoFrame, captions: cut.captions,
  });
  return { success: true, clipId, keys: renders.map((r) => r.s3Key) };
}

/** One run of a render: claims the clip for this run first, so an older run's late writes miss. */
async function renderOnce(job: Queue.Job<ClipRenderJob>, attempt: JobAttempt, make: MakeClipFiles): Promise<RenderResult> {
  const { clipId, userId } = job.data;
  const clip = await Clip.findOneAndUpdate({ _id: clipId }, { $set: { renderAttempt: attempt.token } }, { new: true });
  if (!clip) {
    logger.warn('Clip render skipped: clip missing', { jobId: job.id, clipId });
    return { success: false, reason: 'no-clip' };
  }

  // An audiogram is drawn from the take's sound, so it needs no picture to cut.
  const isAudiogram = clip.kind === 'audiogram';
  step(isAudiogram ? 'render audiogram' : 'render clip', { attempt: attempt.number });
  const track = isAudiogram ? null : await findClipSourceTrack(String(clip.recordingId));
  if (!isAudiogram && !track?.s3Key) {
    // A clip we can't cut must not sit in 'rendering' forever.
    await Clip.updateOne({ _id: clipId, renderAttempt: attempt.token }, { $set: { status: 'error', error: 'No ready video track for this recording' } });
    emitToUser(userId, 'clip-render-failed', { clipId, error: 'No ready video track' });
    logger.warn('Clip render failed: no source track', { jobId: job.id, clipId, recordingId: String(clip.recordingId) });
    return { success: false, reason: 'no-source-track' };
  }

  const made = { paths: [] as string[], keys: [] as string[] };
  try {
    return await cutAndAttach(job, attempt, make, clip, track ?? null, made);
  } catch (error) {
    // Shapes uploaded before a later one failed are not attached to the clip; a retry makes them again.
    for (const key of made.keys) await deleteObject(key);
    logger.error('Clip render failed', { jobId: job.id, clipId, attempt: attempt.number, final: attempt.final, error: (error as Error).message });
    throw error;
  } finally {
    for (const temp of made.paths) await R2FileManager.deleteTempFile(temp);
  }
}

/**
 * The queue's handler. Each run is stopped for real at the job's `timeout`
 * (services/jobAttempt.ts: its ffmpeg killed, its downloads cancelled) and
 * writes to the clip only while it is the clip's current run, so a timed-out
 * first run can no longer mark the clip 'error' under a running or finished
 * retry. `make` is replaceable for checks.
 */
export function clipRenderProcessor(make: MakeClipFiles = makeClipFiles): (job: Queue.Job<ClipRenderJob>) => Promise<RenderResult> {
  return async (job) => {
    const attempt = startAttempt(job);
    try {
      return await attempt.run(() => renderOnce(job, attempt, make));
    } catch (error) {
      if (attempt.final) await handleRenderFailure(job.data.clipId, job.data.userId, (error as Error).message, attempt.token);
      throw error;
    }
  };
}

workOn(clipRenderQueue).process(watch(clipRenderProcessor()));

clipRenderQueue.on('failed', (job, err) => {
  logger.error('Clip render job failed', { jobId: job?.id, clipId: job?.data?.clipId, error: err.message });
});

clipRenderQueue.on('stalled', (job) => {
  logger.warn('Clip render job stalled', { jobId: job.id });
});

/** Downloading the take and uploading the files, on top of the cuts themselves. */
const JOB_TRANSFER_MS = 600_000;

/** The job's time limit: every shape of a clip this long, plus the transfers. A 10-minute clip in 4 shapes gets about 3 hours. */
export function clipJobTimeoutMs(lengthSec: number, shapes: number): number {
  return JOB_TRANSFER_MS + Math.max(1, shapes) * renderTimeoutMs(lengthSec);
}

export async function addClipRenderJob(
  clipId: string,
  userId?: string,
  size: { lengthSec: number; shapes: number } = { lengthSec: 60, shapes: 1 },
): Promise<Queue.Job<ClipRenderJob>> {
  const job = await clipRenderQueue.add(
    { clipId, userId },
    { attempts: 2, backoff: { type: 'exponential', delay: 10000 }, timeout: clipJobTimeoutMs(size.lengthSec, size.shapes) },
  );
  logger.info('Clip render job queued', { jobId: job.id, clipId });
  return job;
}
