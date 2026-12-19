import fs from 'fs/promises';
import mongoose from 'mongoose';
import { Recording } from '../../models/Project';
import { Track, type ITrack } from '../../models/Track';
import { logger } from '../../utils/logger';
import { deleteObject, downloadFromR2, deleteTempFile, getPresignedDownloadUrl, putFileStreamed } from '../r2Service';
import { maybeAutoTranscribe } from '../autoTranscript';
import { notifyTakeReady, notifyUploadFailed } from '../notifyEvents';
import { analyseTrack } from '../trackShots';
import { indexFirst, keyframeGap, measuredDuration, probeMedia, type MediaProbe } from './probe';
import { previewPlan, type PreviewPlan } from './preview';
import { makeProxy, proxyPath } from './proxy';

/**
 * Gets an added file ready for the editor (job: queues/mediaPrepareQueue.ts).
 *
 * 1. Read it from storage without downloading (ffprobe on a signed URL):
 *    length, size, rotation, codecs, keyframe spacing, index position. Stored
 *    on the track; the recording's length is its longest track.
 * 2. Decide (media/preview.ts) whether the browser can play the original. If
 *    it can, the take is editable now. If not, it becomes editable when the
 *    browser copy is ready. A copy made only because the file is heavy never
 *    holds editing up: the editor uses it from its next open.
 * 3. Start the transcript once the sound is ready (services/autoTranscript.ts).
 * 4. Read a video's shots and picture activity once, in the background
 *    (services/trackShots.ts), for the editor's shot ticks and boring finder.
 */

const UNREADABLE = 'This file could not be read. Export it again as MP4 (video) or MP3 (audio) and add it again.';
const NO_LENGTH = 'This file has no playable length. Export it again and add it again.';
const NO_COPY = 'This file could not be prepared for editing. Export it again as MP4 (video) or MP3 (audio) and add it again.';
const URL_HOURS = 6;
const PROGRESS_EVERY_MS = 3000;

/** The track holding the original file of an added recording. */
async function originalTrack(recordingId: string): Promise<ITrack | null> {
  return Track.findOne({ recordingId, sourceId: { $in: ['upload-video-1', 'upload-audio-1'] } });
}

async function fail(recordingId: string, track: ITrack | null, message: string, cause: string): Promise<void> {
  logger.warn('Added file could not be prepared', { recordingId, cause });
  await Recording.updateOne({ _id: recordingId }, { $set: { 'prep.state': 'error', 'prep.error': message, 'prep.doneAt': new Date() }, $unset: { 'prep.progress': 1 } });
  if (track) await Track.updateOne({ _id: track._id }, { $set: { processingError: cause.slice(0, 500) } });
  await notifyUploadFailed(recordingId, message);
}

interface Read { probe: MediaProbe; plan: PreviewPlan; keyframeGapSec?: number }

async function readFile(url: string): Promise<Read | { error: string; cause: string }> {
  const result = await probeMedia(url, 60_000);
  if (!result.ok) return { error: UNREADABLE, cause: `probe: ${result.reason}` };
  const probe = { ...result.probe };
  if (!probe.duration) probe.duration = await measuredDuration(url, probe.kind);
  if (!probe.duration) return { error: NO_LENGTH, cause: 'no duration' };
  const mp4 = probe.container.includes('mp4') || probe.container.includes('mov');
  const [gap, first] = await Promise.all([
    probe.kind === 'video' ? keyframeGap(url, probe.duration) : Promise.resolve(undefined),
    mp4 ? indexFirst(url) : Promise.resolve(undefined),
  ]);
  return { probe, plan: previewPlan({ probe, keyframeGapSec: gap, indexFirst: first }), keyframeGapSec: gap };
}

function probedFields(read: Read): Record<string, unknown> {
  const { probe, plan } = read;
  return {
    duration: probe.duration, format: probe.mimeType, container: probe.container, bitrate: probe.bitrate,
    hasAudio: probe.hasAudio, hasVideo: probe.hasVideo, rotation: probe.rotation, probedAt: new Date(),
    codec: probe.videoCodec ?? probe.audioCodec ?? 'unknown',
    ...(probe.audioCodec ? { audioCodec: probe.audioCodec } : {}),
    ...(probe.sampleRate ? { sampleRate: probe.sampleRate } : {}),
    ...(probe.channels ? { channels: probe.channels } : {}),
    ...(probe.width && probe.height ? { width: probe.width, height: probe.height, resolution: `${probe.width}x${probe.height}` } : {}),
    ...(probe.fps ? { fps: probe.fps } : {}),
    ...(read.keyframeGapSec !== undefined ? { keyframeGapSec: read.keyframeGapSec } : {}),
    proxy: { status: plan.proxy ? 'making' : 'none', reason: plan.reason },
  };
}

/** Editable from now on; the length is the longest track's. */
async function markEditable(recordingId: string, duration: number): Promise<void> {
  await Recording.updateOne(
    { _id: recordingId },
    { $max: { duration }, $set: { 'prep.editable': true, 'prep.editableAt': new Date() } },
  );
  await notifyTakeReady(recordingId);
}

async function buildProxy(recordingId: string, track: ITrack, read: Read): Promise<{ key: string; sizeBytes: number }> {
  const local = await downloadFromR2(track.s3Key);
  const out = proxyPath(read.probe);
  let last = 0;
  try {
    await makeProxy(local, out, read.probe, (pct) => {
      if (Date.now() - last < PROGRESS_EVERY_MS) return;
      last = Date.now();
      void Recording.updateOne({ _id: recordingId }, { $set: { 'prep.progress': pct } }).catch(() => undefined);
      void Track.updateOne({ _id: track._id }, { $set: { 'proxy.progress': pct } }).catch(() => undefined);
    }, read.plan.remux);
    const audio = read.probe.kind === 'audio';
    const key = `uploads/proxies/${track._id}.${audio ? 'm4a' : 'mp4'}`;
    const sizeBytes = await putFileStreamed(key, out, audio ? 'audio/mp4' : 'video/mp4');
    return { key, sizeBytes };
  } finally {
    await deleteTempFile(local);
    await fs.unlink(out).catch(() => undefined);
  }
}

export async function prepareRecording(recordingId: string): Promise<void> {
  const recording = await Recording.findById(recordingId).select('prep');
  if (!recording?.prep || recording.prep.state === 'error') return;
  const track = await originalTrack(recordingId);
  if (!track) { await fail(recordingId, null, UNREADABLE, 'no original track'); return; }

  const started = Date.now();
  const url = await getPresignedDownloadUrl(track.s3Key, URL_HOURS * 3600);
  const read = await readFile(url);
  if ('error' in read) { await fail(recordingId, track, read.error, read.cause); return; }

  await Track.updateOne({ _id: track._id }, { $set: probedFields(read) });
  await Recording.updateOne({ _id: recordingId }, { $set: { 'prep.step': read.plan.proxy ? 'preview' : 'done' } });
  if (!read.plan.blocking) {
    await markEditable(recordingId, read.probe.duration);
    await maybeAutoTranscribe(recordingId);
  }
  logger.info('Added file read', { recordingId, ms: Date.now() - started, kind: read.probe.kind, container: read.probe.container, plan: read.plan });

  if (read.plan.proxy) {
    try {
      const made = await buildProxy(recordingId, track, read);
      // Deleted while the copy was being made: nothing would ever remove it.
      if (!(await Recording.exists({ _id: recordingId }))) { await deleteObject(made.key); return; }
      await Track.updateOne({ _id: track._id }, { $set: { proxy: { status: 'ready', reason: read.plan.reason, key: made.key, sizeBytes: made.sizeBytes } } });
      logger.info('Browser copy made', { recordingId, ms: Date.now() - started, sizeBytes: made.sizeBytes });
    } catch (error) {
      await Track.updateOne({ _id: track._id }, { $set: { proxy: { status: 'error', reason: read.plan.reason, error: (error as Error).message.slice(0, 500) } } });
      if (read.plan.blocking) { await fail(recordingId, track, NO_COPY, (error as Error).message); return; }
      logger.warn('Browser copy failed; the original plays', { recordingId, error: (error as Error).message });
    }
    if (read.plan.blocking) await markEditable(recordingId, read.probe.duration);
  }

  await Recording.updateOne(
    { _id: recordingId },
    { $set: { 'prep.state': 'ready', 'prep.step': 'done', 'prep.doneAt': new Date() }, $unset: { 'prep.progress': 1 } },
  );
  await maybeAutoTranscribe(recordingId);
  if (read.probe.kind === 'video') {
    void analyseTrack({ _id: track._id as mongoose.Types.ObjectId, recordingId: track.recordingId, s3Key: track.s3Key, fps: read.probe.fps })
      .catch((error: Error) => logger.warn('Shot detection did not run', { recordingId, error: error.message }));
  }
}

/** The job gave up (every attempt failed): say so on the recording. */
export async function prepareGaveUp(recordingId: string, reason: string): Promise<void> {
  await fail(recordingId, await originalTrack(recordingId), UNREADABLE, reason);
}
