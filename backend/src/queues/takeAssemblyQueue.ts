import Queue from 'bull';
import mongoose from 'mongoose';

import { MultipartUpload, IMultipartUpload } from '../models/MultipartUpload';
import { Recording, Project, IRecording } from '../models/Project';
import { ensureRecording, markStreamDone, OPEN_TAKE, readTakePart, setTakeGaps, setTakePart, takePartKey, TakeLocked } from '../services/takeParts';
import { gapsOf, indexesToStitch, missingSegmentIndexes, stillExpected } from '../services/takeGaps';
import { Track } from '../models/Track';
import { R2FileManager } from '../services/r2Service';
import { stitchTakeSegments, removeStitchOutput, NoSoundToKeepError } from '../services/takeStitchService';
import { createAudioTracks, createVideoTracks } from '../services/uploadRecordingService';
import { enqueueTakePreview } from './mediaPrepareQueue';
import { primaryStream, withBackup } from '../services/backupCopy/fallback';
import { removeRendered } from '../services/backupCopy/apply';
import { getIOSafe } from '../services/socketService';
import { notifyTakeReady } from '../services/notifyEvents';
import { applyUploadNotice } from '../services/uploadNotice';
import { logger } from '../utils/logger';
import { trackForShow } from '../services/analytics/track';
import { musicStreamIsSilent } from '../services/musicFilter';

import type { TakeAssemblyJob } from '../types/jobs';
import { streamPlan, type StreamPlan } from '../utils/recordSelection';
import { stampForSession } from '../services/takeSelection';
import { deleteObject } from '../services/r2Service';
import { monitorQueue } from '../services/monitoring/jobs';
import { step, tag } from '../services/monitoring/context';
import { hashed } from '../services/monitoring/tags';
import { redisOptions } from '../config/redis';
import { workOn } from '../config/processRole';
import { startAttempt, throwIfAttemptAborted } from '../services/jobAttempt';

export type { TakeAssemblyJob } from '../types/jobs';

/**
 * Turns the uploaded segments of one studio take into ONE Recording with one
 * track per stream (S-1, slice 3). Before this, every finished upload minted
 * its own Recording, so a mid-take reconnect produced a truncated "complete"
 * recording and camera + screen landed as two unrelated recordings.
 *
 * Idempotent by construction: the Recording is upserted on its client id, and
 * a stream is skipped only once it is marked done (tracks saved AND linked).
 * A stream that failed halfway is cleared and redone, so a retry never leaves
 * a half-saved stream behind (services/takeParts.ts).
 */

type TakeStream = 'camera' | 'screen' | 'screen2' | 'screen3' | 'audio' | 'wav' | 'phone' | 'music';

export const takeAssemblyQueue = new Queue<TakeAssemblyJob>('take-assembly', {
  redis: redisOptions(),
});
const watch = monitorQueue(takeAssemblyQueue);

function emitToUser(userId: string, event: string, data: unknown): void {
  const io = getIOSafe();
  if (!io) return;
  try {
    io.to(`user:${userId}`).emit(event, data);
  } catch {
    // Socket.io not initialised (worker-only boot).
  }
}

/** Index → upload for one stream, latest completion winning if a segment was retried. */
export async function loadSegments(
  recordingClientId: string, userId: string, streamType: TakeStream, sessionId?: string,
): Promise<Map<number, IMultipartUpload>> {
  // Only this take's session (security review 2026-12-11): segments sent under another session never join it.
  const uploads = await MultipartUpload.find({
    recordingClientId, userId, streamType, status: 'completed', ...(sessionId ? { sessionId } : {}),
  }).sort({ segmentIndex: 1, completedAt: 1 });
  const byIndex = new Map<number, IMultipartUpload>();
  uploads.forEach((u) => {
    if (typeof u.segmentIndex === 'number') byIndex.set(u.segmentIndex, u);
  });
  return byIndex;
}

/** What a track's sound is. A camera or screen stream kept without its picture (audio-only take) is the mic or the screen's sound. */
function soundSource(streamType: TakeStream, isVideo: boolean): 'camera' | 'screen' | 'mic' | 'system-audio' | 'music' {
  // Sound played through Cue (soundboard, clips into the show): its own track, never a voice (utils/musicFilter.ts).
  if (streamType === 'music') return 'music';
  if (streamType === 'audio' || streamType === 'wav') return 'mic';
  // A phone camera is one more camera of its owner: an angle in the editor (services/editSource.ts).
  if (streamType === 'phone') return isVideo ? 'camera' : 'mic';
  // A second or third screen shared at once (live-multi-screenshare) is one more screen track of its person.
  const screen = streamType === 'screen' || streamType === 'screen2' || streamType === 'screen3';
  if (isVideo) return screen ? 'screen' : 'camera';
  return screen ? 'system-audio' : 'mic';
}

/** The words after the person's name on a track: "Sam (screen 2)". */
function streamLabel(streamType: TakeStream): string {
  if (streamType === 'wav') return 'lossless audio';
  if (streamType === 'phone') return 'phone camera';
  if (streamType === 'screen2' || streamType === 'screen3') return `screen ${streamType.slice(-1)}`;
  return streamType;
}

/**
 * How this person's stream of this take is assembled, from the take's own stamp only (utils/recordSelection.ts
 * streamPlan; rec-selective-mixminus): what the host left out, at the take's start or from a moment during it,
 * never becomes part of a track, whatever was uploaded.
 */
async function planFor(data: TakeAssemblyJob, streamType: TakeStream): Promise<StreamPlan> {
  // A take with no session (an older path, no guests): nothing to leave out.
  if (!data.sessionId) return streamPlan({ stamp: null, userId: data.userId, ownerId: data.userId, stream: streamType });
  // The Recording's own session (bound in ensureRecording), never a search by take id (services/takeSelection.ts).
  const s = await stampForSession(data.sessionId, data.recordingClientId);
  if (s?.stamp) return streamPlan({ stamp: s.stamp, userId: data.userId, ownerId: s.ownerId, stream: streamType });
  // Fail closed, for everyone: every session take is stamped at its start by the server (stampTakeStart), so one
  // without a stamp on this session was never started here.
  logger.warn('Take stream dropped: no selection stamp for this session take', { recordingClientId: data.recordingClientId, streamType });
  return { skip: 'No selection stamp for this take.', dropVideo: true, dropAudio: true, leftOut: true };
}


/**
 * Deletes this person's raw segments of this take from storage for every stream type the stamp leaves out,
 * declared or not (security review 2026-12-11): what was left out is never kept anywhere. Exported for its check.
 */
export async function dropLeftOutSegments(data: Pick<TakeAssemblyJob, 'recordingClientId' | 'userId' | 'sessionId' | 'part'>, planOf: (stream: TakeStream) => Promise<StreamPlan>): Promise<number> {
  // Only this job's own part: the phone job its phone stream, the person's job everything else (each assembles its own).
  const own = data.part === 'phone' ? { streamType: 'phone' } : { streamType: { $ne: 'phone' } };
  const rows = await MultipartUpload.find({ recordingClientId: data.recordingClientId, userId: data.userId, ...own, ...(data.sessionId ? { sessionId: data.sessionId } : {}) }).select('key streamType');
  const plans = new Map<string, StreamPlan>();
  let deleted = 0;
  for (const r of rows) {
    const stream = (r.streamType ?? 'camera') as TakeStream;
    if (!plans.has(stream)) plans.set(stream, await planOf(stream));
    if (!plans.get(stream)?.leftOut) continue;
    await deleteObject(r.key).catch((err: Error) => logger.warn('Left-out segment not deleted', { error: err.message }));
    deleted++;
  }
  if (deleted) logger.info('Left-out segments deleted', { recordingClientId: data.recordingClientId, count: deleted });
  return deleted;
}

/**
 * The new tracks replace the stream's old ones (an earlier attempt's, or what the server built while the device
 * was away) in ONE write conditional on the take still being open (takeParts.ts OPEN_TAKE). A take approved or
 * trashed meanwhile matches nothing: the new tracks are removed and the old media stays exactly as it was.
 */
export async function swapTracks(recordingId: unknown, old: Array<{ _id: mongoose.Types.ObjectId; s3Key?: string }>, added: mongoose.Types.ObjectId[]): Promise<void> {
  const oldIds = old.map((t) => t._id);
  const done = await Recording.updateOne({ _id: recordingId, ...OPEN_TAKE }, [
    { $set: { trackIds: { $setUnion: [{ $setDifference: [{ $ifNull: ['$trackIds', []] }, oldIds] }, added] } } },
  ]);
  if (done.matchedCount !== 1) {
    await Track.deleteMany({ _id: { $in: added } });
    throw new TakeLocked('approved');
  }
  if (!old.length) return;
  await Track.deleteMany({ _id: { $in: oldIds } });
  await Promise.all(old.map((t) => (t.s3Key?.startsWith('uploads/') ? deleteObject(t.s3Key).catch(() => false) : false)));
}

/** Uploads one assembled stream and saves its tracks on the take. */
async function saveStreamTracks(
  data: TakeAssemblyJob, recording: IRecording, streamType: TakeStream,
  file: { outputPath: string; size: number; mimeType: string; durationSec: number; hasAudio: boolean; width?: number; height?: number },
  old: Array<{ _id: mongoose.Types.ObjectId; s3Key?: string }>,
): Promise<void> {
  const isVideo = file.mimeType.startsWith('video/');
  const { key } = await R2FileManager.uploadToR2(file.outputPath, isVideo ? 'video' : 'audio');
  const source = {
    participantId: data.userId,
    name: `${data.name} (${streamLabel(streamType)})`,
    size: file.size,
    mimeType: file.mimeType,
    sourceId: `take-${data.userId}-${streamType}`,
    sourceType: soundSource(streamType, isVideo),
    durationSec: file.durationSec,
    hasAudio: file.hasAudio,
    width: file.width,
    height: file.height,
  };
  // A phone camera's sound stays inside its file (Sync by sound reads it) and never becomes a separate
  // mic track, so the person's own mic is always the voice the editor plays.
  const phone = streamType === 'phone';
  const trackIds = isVideo ? await createVideoTracks(phone ? { ...source, hasAudio: false } : source, recording, key) : phone ? [] : await createAudioTracks(source, recording, key);
  await swapTracks(recording._id, old, trackIds);
  // 4K and 60 fps takes edit from a 720p copy (services/media/takePreview.ts); the original is kept for export.
  if (isVideo && trackIds[0]) {
    void enqueueTakePreview({ recordingId: String(recording._id), userId: data.userId, trackId: String(trackIds[0]) })
      .catch((err: Error) => logger.warn('Take preview not queued', { recordingId: String(recording._id), error: err.message }));
  }
}

/** Download → stitch → upload → tracks for one stream. Returns the stitched duration. */
async function assembleStream(
  data: TakeAssemblyJob, recording: IRecording, streamType: TakeStream, declared: number, plan: StreamPlan,
): Promise<number> {
  // Per participant AND stream: a session take holds every participant's camera.
  const sourceId = `take-${data.userId}-${streamType}`;
  const part = takePartKey(data.userId, data.part);
  const done = (await readTakePart(String(recording._id), part))?.streams?.[streamType];
  if (done) return done.durationSec;
  // An earlier attempt's tracks, or the ones built while the device was away: replaced only once the new ones exist (swapTracks).
  const old = await Track.find({ recordingId: recording._id, sourceId: { $in: [sourceId, `${sourceId}-audio`] } }).select('_id s3Key')
    .lean<Array<{ _id: mongoose.Types.ObjectId; s3Key?: string }>>();

  const segments = await loadSegments(data.recordingClientId, data.userId, streamType, data.sessionId);
  const lost = data.lost?.[streamType];
  // Missing and not declared lost: it may still land, so throw and let the job's retry backoff give it time.
  const missing = stillExpected(missingSegmentIndexes(segments.keys(), declared), lost);
  if (missing.length) {
    throw new Error(`Take ${data.recordingClientId} ${streamType} is missing segments ${missing.join(',')} — not stitching across a gap`);
  }

  // Lost segments are left out; the stitcher fills their stretch from the others' start times.
  const ordered = indexesToStitch(declared, lost).filter((i) => segments.has(i)).map((i) => segments.get(i)!);
  const localPaths: string[] = [];
  let outputPath: string | null = null;
  let backupPath: string | null = null;
  try {
    for (const seg of ordered) localPaths.push(await R2FileManager.downloadFromR2(seg.key));
    const own = await stitchTakeSegments(localPaths, ordered.map((seg) => Number(seg.segmentStartMs)), { dropVideo: data.audioOnly || plan.dropVideo, dropAudio: plan.dropAudio });
    outputPath = own.outputPath;
    // The person's picture-and-voice stream: holes in it are filled from the server's backup copy, when there is one.
    const backup = !data.part && primaryStream(data.streams) === streamType ? await withBackup(String(recording._id), data.userId, own) : null;
    if (backup?.rendered) backupPath = backup.file.outputPath;
    const stitched = { ...own, ...(backup?.file ?? {}) };
    if (streamType === 'music' && await musicStreamIsSilent(stitched.outputPath)) {
      // The host played no music this take: nothing to keep.
      if (!(await markStreamDone(String(recording._id), data.userId, streamType, 0))) throw new TakeLocked('approved');
      logger.info('Take music stream skipped: silent', { recordingId: String(recording._id) });
      return 0;
    }
    await saveStreamTracks(data, recording, streamType, stitched, old);
    if (!(await markStreamDone(String(recording._id), part, streamType, stitched.durationSec, stitched.covered))) throw new TakeLocked('approved');

    logger.info('Take stream assembled', {
      recordingId: String(recording._id), streamType, segments: declared, mode: stitched.mode, durationSec: stitched.durationSec,
    });
    return stitched.durationSec;
  } catch (error) {
    if (!(error instanceof NoSoundToKeepError)) throw error;
    // Audio-only take, silent picture: there is nothing to keep, and that is not a failure.
    if (!(await markStreamDone(String(recording._id), part, streamType, 0))) throw new TakeLocked('approved');
    logger.info('Take stream skipped: audio-only take, stream has no sound', { recordingId: String(recording._id), streamType });
    return 0;
  } finally {
    await Promise.all(localPaths.map((p) => R2FileManager.deleteTempFile(p)));
    if (outputPath) removeStitchOutput(outputPath);
    if (backupPath) removeRendered(backupPath);
  }
}

/**
 * The inbox after one person's part settles: the host's "didn't finish" line
 * moves on (utils/uploadNotice.ts), and once no part is still assembling and
 * some part is usable, the owner hears the take is ready (once per take).
 */
async function announce(data: TakeAssemblyJob, recordingId: string, upload: 'complete' | 'gaps' | 'failed', gaps = 0): Promise<void> {
  // A phone camera's part never moves its owner's "didn't finish" line: that one is about their own upload.
  if (!data.part) await applyUploadNotice(data.recordingClientId, data.userId, upload, gaps);
  const take = await Recording.findById(recordingId).select('status duration').lean<{ status?: string; duration?: number }>().catch(() => null);
  if (take?.status !== 'ready') return;
  await notifyTakeReady(recordingId);
  trackForShow(data.projectId, 'recording_finished', { minutes: Math.round((take.duration ?? 0) / 6) / 10 }, { dedupeKey: recordingId });
}

/** One run of the assembly; past its time limit it stops (services/jobAttempt.ts) and writes nothing more. */
async function assembleOnce(data: TakeAssemblyJob, recording: IRecording, part: string): Promise<{ recordingId: string }> {
  const recordingId = String(recording._id);
  let longest = 0;
  const entries = Object.entries(data.streams) as [TakeStream, number][];
  for (const [streamType, declared] of entries) {
    if (!declared) continue;
    step('assemble stream', { stream: streamType, segments: declared });
    const plan = await planFor(data, streamType);
    if (!plan.skip) longest = Math.max(longest, await assembleStream(data, recording, streamType, declared, plan));
    else logger.info('Take stream not assembled', { recordingId, streamType, reason: plan.skip });
  }
  // Every stream type this person uploaded for the take, declared or not: what the stamp leaves out is deleted.
  await dropLeftOutSegments(data, (stream) => planFor(data, stream));
  const gaps = entries.flatMap(([streamType]) => gapsOf(streamType, data.lost?.[streamType]));
  step('streams assembled', { gaps: gaps.length });
  throwIfAttemptAborted();
  await setTakeGaps(recordingId, part, gaps);
  if (gaps.length) logger.warn('Take assembled around lost segments', { recordingId, userId: data.userId, gaps });

  // $max: participants finish in any order; the take is as long as its longest track.
  await Recording.updateOne(
    { _id: recording._id, ...OPEN_TAKE },
    { $set: { recordingEndedAt: new Date() }, $max: { duration: Math.round(longest * 1000) / 1000 } },
  );
  if (!(await setTakePart(String(recording._id), part, 'ready'))) throw new TakeLocked('approved');
  await Project.updateOne(
    { _id: new mongoose.Types.ObjectId(data.projectId) },
    { $addToSet: { recordings: recording._id } },
  );

  if (!data.part) emitToUser(data.userId, 'recording-take-ready', { recordingClientId: data.recordingClientId, recordingId });
  await announce(data, recordingId, gaps.length ? 'gaps' : 'complete', gaps.length);
  return { recordingId };
}

workOn(takeAssemblyQueue).process(watch(async (job) => {
  const data = job.data;
  let recording: IRecording;
  try {
    recording = await ensureRecording(data);
  } catch (error) {
    // Approved or in the Trash since the job was queued: its media is not rebuilt, and nothing is marked failed.
    if (error instanceof TakeLocked) { logger.info('Take assembly skipped: the take is locked', { take: data.recordingClientId, reason: error.reason }); return { skipped: error.reason }; }
    throw error;
  }
  const recordingId = String(recording._id);
  const part = takePartKey(data.userId, data.part);
  tag('recording', hashed(recordingId));
  // Read once at the start: Bull raises job.attemptsMade on this same object when a run times out,
  // and a leftover run reading it later took itself for the last one and marked the part failed under the retry.
  const attempt = startAttempt(job);
  try {
    return await attempt.run(() => assembleOnce(data, recording, part));
  } catch (error) {
    const message = (error as Error).message;
    const isFinalAttempt = attempt.final;
    if (isFinalAttempt) {
      await setTakePart(String(recording._id), part, 'error', message);
      if (!data.part) emitToUser(data.userId, 'recording-take-failed', { recordingClientId: data.recordingClientId, recordingId, error: message });
      await announce(data, recordingId, 'failed');
    }
    logger.error('Take assembly failed', { jobId: job.id, recordingId, attempt: attempt.number, final: isFinalAttempt, error: message });
    throw error;
  }
}));

takeAssemblyQueue.on('stalled', (job) => {
  logger.warn('Take assembly job stalled', { jobId: job.id });
});

/**
 * One job per take per user. A deterministic id makes a double "complete"
 * (retry, double click, two tabs) collapse into one job while it is queued.
 */
export async function addTakeAssemblyJob(data: TakeAssemblyJob): Promise<Queue.Job<TakeAssemblyJob>> {
  const job = await takeAssemblyQueue.add(data, {
    jobId: `take:${takePartKey(data.userId, data.part)}:${data.recordingClientId}`,
    attempts: 3,
    backoff: { type: 'exponential', delay: 10000 },
    timeout: 30 * 60 * 1000,
    removeOnComplete: true,
    removeOnFail: true,
  });
  logger.info('Take assembly queued', { jobId: job.id, recordingClientId: data.recordingClientId, streams: data.streams });
  return job;
}
