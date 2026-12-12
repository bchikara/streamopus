import mongoose from 'mongoose';
import { ShowBookends } from '../models/ShowBookends';
import { Track } from '../models/Track';
import { Clip } from '../models/Clip';
import { Chunk } from '../models/Chunk';
import { WaveformChunk } from '../models/WaveformChunk';
import { MultipartUpload } from '../models/MultipartUpload';
import { deleteObject, r2MultipartService } from './r2Service';
import { logger } from '../utils/logger';
import { Project, Recording, Edit } from '../models/Project';
import { ownCover } from './thumbnails/coverKey';
import { Transcript } from '../models/Transcript';
import Session from '../models/Session';
import Marker from '../models/Marker';
import { LiveTranscriptLine } from '../models/LiveTranscriptLine';
import { StreamChatMessage } from '../models/StreamChatMessage';
import { ChapterSet } from '../models/Chapter';
import { MetadataDraft } from '../models/MetadataDraft';
import { EditAssistRun } from '../models/EditAssistRun';
import { RepurposeDraft } from '../models/RepurposeDraft';
import { TrackPeaks } from '../models/TrackPeaks';
import { TrackShots } from '../models/TrackShots';
import { TakeAvSignals } from '../models/TakeAvSignals';
import { CleanSound } from '../models/CleanSound';
import { AudioEnhance } from '../models/AudioEnhance';
import { FootageJob } from '../models/FootageJob';
import { MediaFolder } from '../models/MediaFolder';
import { purgeExports } from './export/exportStore';
import { deleteVersions } from './editVersions';
import { purgeReviewOf } from './review/reviewCleanup';
import { purgeQuoteCards } from './quoteCardPurge';
import ProcessingJob from '../models/ProcessingJob';
import { deletePublisherOfRecording } from './publisher/privacy';

/**
 * Everything a recording owns besides its own document: the stored files
 * (each track, the poster thumbnail, the original uploads, rendered clips)
 * and the rows that point at them. Deleting a recording used to remove only
 * the Recording, leaving all of this behind, so storage filled with files
 * nothing could reach.
 *
 * Only keys under uploads/ are deleted: every object Cue writes lives there,
 * and anything else (a placeholder like pending-extraction/, an external
 * URL) is not ours to remove. A file that fails to delete is logged and the
 * rest continue; the rows still go, since nothing could show them anyway.
 */

interface PurgeTarget {
  _id: unknown;
  thumbnail?: string;
  tempRecordingId?: string;
  /** The take's session; read from the row when the caller did not select it. */
  sessionId?: unknown;
}

export interface PurgeResult { files: number; failed: number }

function storageKey(raw: string | undefined | null): string | null {
  if (!raw) return null;
  let key = raw;
  if (/^https?:\/\//.test(key)) {
    try { key = new URL(key).pathname.replace(/^\/+/, ''); } catch { return null; }
  }
  // Covers made in the thumbnail designer (take, clip, edit) live under thumbnails/custom/ and are Cue's too.
  return key.startsWith('uploads/') || ownCover(key) ? key : null;
}

async function collect(recordingId: mongoose.Types.ObjectId, target: PurgeTarget) {
  const [tracks, clips, cleaned, steadied, multi, enhanced, edits] = await Promise.all([
    Track.find({ recordingId }).select('s3Key url proxy.key').lean<{ s3Key?: string; url?: string; proxy?: { key?: string } }[]>(),
    Clip.find({ recordingId }).select('s3Key thumbnail').lean<{ s3Key?: string; thumbnail?: string }[]>(),
    CleanSound.find({ recordingId }).select('key previewKey').lean<{ key?: string; previewKey?: string }[]>(),
    FootageJob.find({ recordingId, key: { $exists: true } }).select('key').lean<{ key?: string }[]>(),
    Recording.findById(recordingId).select('multitrack.files.r2Key multitrack.files.alignedKey backupCopy.pieces.key').lean<{ multitrack?: { files?: Array<{ r2Key?: string; alignedKey?: string }> }; backupCopy?: { pieces?: Array<{ key?: string }> } }>(),
    AudioEnhance.find({ recordingId }).select('masterKey afterKey beforeKey').lean<{ masterKey?: string; afterKey?: string; beforeKey?: string }[]>(),
    Edit.find({ recordingId }).select('thumbnail').lean<{ thumbnail?: string }[]>(),
  ]);
  // Files imported together: the originals as they were added, besides the copies placed on the take (services/multitrack/).
  const multiKeys = (multi?.multitrack?.files ?? []).flatMap((f) => [storageKey(f.r2Key), storageKey(f.alignedKey)]);
  // The server's backup copy of each person (uploads/backup-copy/, services/backupCopy/).
  multiKeys.push(...(multi?.backupCopy?.pieces ?? []).map((p) => storageKey(p.key)));
  const trackKeys = [...tracks.flatMap((t) => [storageKey(t.s3Key), storageKey(t.url)]), ...multiKeys];
  // Browser copies of added files (uploads/proxies/), not originals: never matched to an upload row below.
  const proxyKeys = tracks.map((t) => storageKey(t.proxy?.key));
  // Sound clean-up copies (uploads/clean-sound/).
  const cleanKeys = cleaned.flatMap((c) => [storageKey(c.key), storageKey(c.previewKey)]);
  // Enhanced audio renditions (uploads/audio-enhance/).
  cleanKeys.push(...enhanced.flatMap((e) => [storageKey(e.masterKey), storageKey(e.afterKey), storageKey(e.beforeKey)]));
  // Steadied copies (uploads/steady/).
  cleanKeys.push(...steadied.map((c) => storageKey(c.key)));
  // The edits' covers (their exports' files and covers go in purgeExports).
  cleanKeys.push(...edits.map((e) => storageKey(e.thumbnail)));
  const uploadQuery = target.tempRecordingId
    ? { $or: [{ recordingClientId: target.tempRecordingId }, { key: { $in: trackKeys.filter(Boolean) } }] }
    : { key: { $in: trackKeys.filter(Boolean) } };
  const uploads = await MultipartUpload.find(uploadQuery).select('key uploadId status')
    .lean<{ _id: unknown; key: string; uploadId: string; status: string }[]>();
  const keys = new Set<string>();
  [...trackKeys, ...proxyKeys, ...cleanKeys, ...clips.flatMap((c) => [storageKey(c.s3Key), storageKey(c.thumbnail)]), storageKey(target.thumbnail), ...uploads.map((u) => storageKey(u.key))]
    .forEach((k) => { if (k) keys.add(k); });
  return { keys, uploads };
}

export async function purgeRecordingData(target: PurgeTarget): Promise<PurgeResult> {
  const recordingId = new mongoose.Types.ObjectId(String(target._id));
  const { keys, uploads } = await collect(recordingId, target);

  // Unfinished multipart uploads hold parts that only an abort releases.
  for (const u of uploads.filter((x) => x.status !== 'completed')) {
    await r2MultipartService.abortUpload(u.uploadId).catch((e: Error) =>
      logger.warn('Abort of unfinished upload failed', { uploadId: u.uploadId, error: e.message }));
  }

  let failed = 0;
  for (const key of keys) {
    if (!(await deleteObject(key))) {
      failed++;
      logger.warn('Stored file not deleted', { recordingId: String(recordingId), key });
    }
  }

  // Exports of this take's edits: stopped when still rendering, and their stored files removed.
  await purgeExports({ recordingId });
  // Quote cards of its lines, with their PNG and video (the PNG can carry a speaker's photo).
  await purgeQuoteCards({ recordingId });

  // Rows kept by take id are matched in this take's session only: take ids are made by the host's browser,
  // so another session may use the same one (security review 2026-12-11).
  const sessionId = target.sessionId ?? (await Recording.findById(recordingId).select('sessionId').lean<{ sessionId?: mongoose.Types.ObjectId }>())?.sessionId;
  const byTake = target.tempRecordingId && sessionId ? { sessionId, takeId: target.tempRecordingId } : null;

  await Promise.all([
    Track.deleteMany({ recordingId }),
    Clip.deleteMany({ recordingId }),
    // Publisher drafts of its clips and their log lines.
    deletePublisherOfRecording(recordingId),
    ChapterSet.deleteMany({ recordingId }),
    MetadataDraft.deleteMany({ recordingId }),
    RepurposeDraft.deleteMany({ recordingId }),
    EditAssistRun.deleteMany({ recordingId }),
    // The video editor's edits of this take and its detailed waveforms.
    Edit.deleteMany({ recordingId }),
    deleteVersions({ recordingId }),
    TrackPeaks.deleteMany({ recordingId }),
    TakeAvSignals.deleteMany({ recordingId }),
    TrackShots.deleteMany({ recordingId }),
    CleanSound.deleteMany({ recordingId }),
    AudioEnhance.deleteMany({ recordingId }),
    FootageJob.deleteMany({ recordingId }),
    Chunk.deleteMany({ recordingId }),
    WaveformChunk.deleteMany({ recordingId }),
    ProcessingJob.deleteMany({ recordingId }),
    ...(byTake ? [Marker.deleteMany(byTake), LiveTranscriptLine.deleteMany(byTake)] : []),
    // Viewer stream chat saved with this take (services/streamChat/persist.ts).
    ...(byTake ? [StreamChatMessage.deleteMany(byTake)] : []),
    MultipartUpload.deleteMany({ _id: { $in: uploads.map((u) => u._id) } }),
    // Review comments and links on this take and its edits.
    purgeReviewOf({ recordingId }),
    // Out of the editor's media bin folders (the folders themselves stay).
    MediaFolder.updateMany({ recordingIds: recordingId }, { $pull: { recordingIds: recordingId } }),
  ]);

  logger.info('Recording storage purged', { recordingId: String(recordingId), files: keys.size - failed, failed });
  return { files: keys.size - failed, failed };
}

/**
 * Delete a show (Project) the caller owns, with every recording in it and
 * everything those recordings own. Sessions that pointed at the show are
 * kept but unlinked. Returns false when the show is missing or not theirs.
 */
export async function deleteProjectWithContents(projectId: string, userId: string): Promise<boolean> {
  if (!mongoose.Types.ObjectId.isValid(projectId)) return false;
  const project = await Project.findOne({ _id: projectId, userId });
  if (!project) return false;

  const recordings = await Recording.find({ projectId }).select('_id thumbnail tempRecordingId transcriptId sessionId');
  for (const r of recordings) {
    await purgeRecordingData(r);
    if (r.transcriptId) await Transcript.deleteOne({ _id: r.transcriptId });
  }

  await Session.updateMany({ projectId }, { $unset: { projectId: 1 } });
  await purgeExports({ projectId });
  const editIds = await Edit.find({ projectId }).distinct('_id');
  await Promise.all([
    Recording.deleteMany({ projectId }),
    Edit.deleteMany({ projectId }),
    deleteVersions({ editIdIn: editIds }),
    MediaFolder.deleteMany({ projectId }),
    purgeReviewOf({ projectId }),
    ShowBookends.deleteMany({ projectId }),
  ]);
  await Project.deleteOne({ _id: projectId });
  logger.info('Show deleted with its recordings', { projectId, recordings: recordings.length });
  return true;
}
