import mongoose from 'mongoose';
import { Project, Recording } from '../../models/Project';
import { Track } from '../../models/Track';
import { R2FileManager, deleteObject } from '../r2Service';
import { probeSegment, type StitchedTake } from '../takeStitchService';
import { markStreamDone, OPEN_TAKE, readTakePart, setTakePart, takeLocked, TakeLocked, type TakeStreamDone } from '../takeParts';
import { swapTracks } from '../takeTracks';
import { createAudioTracks, createVideoTracks } from '../uploadRecordingService';
import { logger } from '../../utils/logger';
import { decisionFor, noteBackupUse, readBackupCopy, removeRendered, renderWithBackup, scheduleBackupDeletion, type LocalFile, type Rendered } from './apply';
import { primaryStream, settleAction, type FallbackDecision } from './plan';
import type { RecordingBackupCopy } from '../../types/backupCopy';

/**
 * When a person's backup copy is used (tracker rec-backup-cloud):
 *   - in take assembly, right after their own file is stitched (withBackup);
 *   - after the take, once the backup files are saved, for people already
 *     assembled whose own file has holes (repairPerson);
 *   - REC_BACKUP_WAIT_MIN after the take, for people whose own recording never
 *     arrived or failed (wholeFromBackup). If theirs arrives later, assembly
 *     replaces the backup tracks (same source id) with their own.
 * Their own recording is always preferred; only the missing stretches come
 * from the backup, on the take's clock.
 */

type Stream = 'camera' | 'audio';

export { primaryStream };

/** Every backup file of this person is saved or failed: none is still being written. */
function settledFor(copy: RecordingBackupCopy | null, userId: string): boolean {
  const mine = copy?.pieces.filter((p) => p.userId === userId) ?? [];
  return mine.length > 0 && mine.every((p) => p.status !== 'recording');
}

async function afterDecision(recordingId: string, userId: string, copy: RecordingBackupCopy | null, decision: FallbackDecision): Promise<void> {
  if (!copy) return;
  await noteBackupUse(recordingId, userId, decision);
  if (decision.kind === 'none' && settledFor(copy, userId)) await scheduleBackupDeletion(recordingId, userId);
}

/**
 * Take assembly: the person's stream was just stitched. Returns the file to
 * keep: the stitched one, or one with the backup in its holes. A failure here
 * keeps the stitched file (the take is never lost to its safety copy).
 */
export async function withBackup(recordingId: string, userId: string, stitched: StitchedTake): Promise<{ file: StitchedTake | Rendered; rendered: boolean; decision: FallbackDecision }> {
  const keep = { file: stitched, rendered: false, decision: { kind: 'none' } as FallbackDecision };
  try {
    const copy = await readBackupCopy(recordingId);
    const decision = decisionFor(copy, userId, { durationSec: stitched.durationSec, covered: stitched.covered });
    if (!copy || decision.kind === 'none') {
      await afterDecision(recordingId, userId, copy, decision);
      return keep;
    }
    const isVideo = stitched.mimeType.startsWith('video/');
    const local: LocalFile = {
      path: stitched.outputPath, durationSec: stitched.durationSec, covered: stitched.covered, hasAudio: stitched.hasAudio,
      frame: isVideo && stitched.width && stitched.height ? { width: stitched.width, height: stitched.height, fps: stitched.fps } : null,
    };
    const file = await renderWithBackup(copy, userId, decision, local, !isVideo);
    await afterDecision(recordingId, userId, copy, decision);
    return { file, rendered: true, decision };
  } catch (error) {
    logger.warn('Backup copy could not be used; keeping the person\'s own file', { recordingId, userId, error: (error as Error).message });
    return keep;
  }
}

/**
 * Saves `file` as the person's tracks for `stream`, replacing whatever was there: the new tracks are made first and
 * swapped in with one write conditional on the take still being open (services/takeTracks.ts). A take approved or
 * trashed meanwhile keeps its old tracks; the new file is removed and TakeLocked thrown.
 */
export async function replaceStreamTracks(recordingId: string, userId: string, stream: Stream, file: Rendered, label: string): Promise<void> {
  const recording = await Recording.findById(recordingId);
  if (!recording) throw new Error(`Recording ${recordingId} no longer exists`);
  const sourceId = `take-${userId}-${stream}`;
  const isVideo = file.mimeType.startsWith('video/');
  const { key } = await R2FileManager.uploadToR2(file.outputPath, isVideo ? 'video' : 'audio');
  const old = await Track.find({ recordingId, sourceId: { $in: [sourceId, `${sourceId}-audio`] } }).select('_id s3Key').lean<Array<{ _id: mongoose.Types.ObjectId; s3Key?: string }>>();
  const source = {
    participantId: userId, name: `${recording.name} (${label})`, size: file.size, mimeType: file.mimeType, sourceId,
    sourceType: (isVideo ? 'camera' : 'mic') as 'camera' | 'mic', durationSec: file.durationSec, hasAudio: file.hasAudio,
    ...(file.width && file.height ? { width: file.width, height: file.height } : {}),
  };
  const ids = isVideo ? await createVideoTracks(source, recording, key) : await createAudioTracks(source, recording, key);
  try {
    await swapTracks(recordingId, old, ids);
  } catch (error) {
    if (error instanceof TakeLocked) await deleteObject(key).catch(() => false);
    throw error;
  }
  await Recording.updateOne({ _id: recordingId, ...OPEN_TAKE }, { $max: { duration: Math.round(file.durationSec * 1000) / 1000 } });
  if (!(await markStreamDone(recordingId, userId, stream, file.durationSec, file.covered))) throw new TakeLocked('approved');
}

/** A person already assembled from their own file: fill its holes from the saved backup. */
export async function repairPerson(recordingId: string, userId: string): Promise<FallbackDecision> {
  if (await takeLocked(recordingId)) return { kind: 'none' };
  const part = await readTakePart(recordingId, userId);
  const stream = primaryStream(part?.streams);
  if (!part || part.status === 'assembling' || !stream) return { kind: 'none' };
  const done = part.streams?.[stream] as TakeStreamDone;
  const copy = await readBackupCopy(recordingId);
  const decision = decisionFor(copy, userId, { durationSec: done.durationSec, covered: done.covered ?? [{ fromSec: 0, toSec: done.durationSec }] });
  if (!copy || decision.kind === 'none') {
    await afterDecision(recordingId, userId, copy, decision);
    return decision;
  }
  const track = await Track.findOne({ recordingId, sourceId: `take-${userId}-${stream}` }).select('s3Key').lean<{ s3Key?: string }>();
  if (!track?.s3Key) return { kind: 'none' };
  const localPath = await R2FileManager.downloadFromR2(track.s3Key);
  let rendered: Rendered | null = null;
  try {
    const probe = await probeSegment(localPath);
    const local: LocalFile = {
      path: localPath, durationSec: done.durationSec, covered: done.covered ?? [{ fromSec: 0, toSec: done.durationSec }],
      hasAudio: Boolean(probe.audio), frame: probe.video ? { width: probe.video.width, height: probe.video.height, fps: probe.fps } : null,
    };
    rendered = await renderWithBackup(copy, userId, decision, local, !probe.video);
    try {
      await replaceStreamTracks(recordingId, userId, stream, rendered, `${stream}, with backup copy`);
    } catch (error) {
      if (error instanceof TakeLocked) return { kind: 'none' };
      throw error;
    }
    await afterDecision(recordingId, userId, copy, decision);
    return decision;
  } finally {
    await R2FileManager.deleteTempFile(localPath);
    if (rendered) removeRendered(rendered.outputPath);
  }
}

/** Nothing of this person's own recording arrived (or it failed): the backup becomes their recording. */
export async function wholeFromBackup(recordingId: string, userId: string): Promise<FallbackDecision> {
  // Approved or in the Trash: the backup never replaces what is there.
  if (await takeLocked(recordingId)) return { kind: 'none' };
  const copy = await readBackupCopy(recordingId);
  const decision = decisionFor(copy, userId, null);
  if (!copy || decision.kind === 'none') return decision;
  const rec = await Recording.findById(recordingId).select('audioOnly projectId').lean<{ audioOnly?: boolean; projectId: mongoose.Types.ObjectId }>();
  if (!rec) return { kind: 'none' };
  const rendered = await renderWithBackup(copy, userId, decision, null, Boolean(rec.audioOnly));
  try {
    const stream: Stream = rendered.mimeType.startsWith('video/') ? 'camera' : 'audio';
    try {
      await replaceStreamTracks(recordingId, userId, stream, rendered, 'backup copy');
    } catch (error) {
      if (error instanceof TakeLocked) return { kind: 'none' };
      throw error;
    }
    // Not marked as the person's own stream: if their upload arrives after all, assembly replaces this.
    await Recording.updateOne({ _id: recordingId }, { $unset: { [`takeParts.${userId}.streams.${stream}`]: 1 } });
    await setTakePart(recordingId, userId, 'ready');
    await Project.updateOne({ _id: rec.projectId }, { $addToSet: { recordings: new mongoose.Types.ObjectId(recordingId) } });
    await noteBackupUse(recordingId, userId, decision);
    return decision;
  } finally {
    removeRendered(rendered.outputPath);
  }
}

export type Settled = 'done' | 'waiting';

/** After the wait: whatever state the person's own recording is in, settle them. */
export async function settlePerson(recordingId: string, userId: string): Promise<Settled> {
  const action = settleAction(await readTakePart(recordingId, userId));
  if (action === 'wait') return 'waiting';
  if (action === 'repair') await repairPerson(recordingId, userId);
  if (action === 'whole') await wholeFromBackup(recordingId, userId);
  return 'done';
}
