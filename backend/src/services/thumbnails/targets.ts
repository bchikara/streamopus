import mongoose from 'mongoose';
import { POSTER_RESET } from '../posterUrl';
import { Edit, Export, Recording } from '../../models/Project';
import { Clip } from '../../models/Clip';
import { TrackShots } from '../../models/TrackShots';
import { findClipSourceTrack } from '../clipSource';
import { effectiveClip, type ClipRangeFields } from '../clipAdjustService';
import { captionWordsFor } from '../clipCaptionFile';
import { canInProject, editFor, exportFor } from '../workspaceAccess';
import type { WorkspaceAction } from '../../utils/workspaceRoles';
import { deleteObject, getPresignedDownloadUrl } from '../r2Service';
import { streamService } from '../streamService';
import type { ThumbAspect } from '../../utils/thumbDesign';
import type { ScoreContext } from '../../utils/thumbScore';
import { logger } from '../../utils/logger';

/**
 * What a thumbnail is made for, and where its frames come from:
 * - take: the take's main picture (services/clipSource: the program file
 *   with everyone, else a camera); its cover is `Recording.thumbnail`, the
 *   picture the Library shows.
 * - edit: its take's picture; `Edit.thumbnail`.
 * - export: the exported video itself when it is ready (it has the edit's
 *   cuts and look), else the take; `Export.thumbnail`.
 * - episode: an audio export (the podcast episode); frames from the take
 *   when it has a picture, else none (brand colours only); the cover is also
 *   written into the MP3/M4A as its episode image (episodeImage.ts).
 * - clip: the cut clip file when it is made, else the take inside its range;
 *   `Clip.thumbnail`.
 */

export const THUMB_KINDS = ['take', 'edit', 'export', 'episode', 'clip'] as const;
export type ThumbKind = (typeof THUMB_KINDS)[number];
export const isThumbKind = (v: unknown): v is ThumbKind => typeof v === 'string' && (THUMB_KINDS as readonly string[]).includes(v);

/** Covers made here are stored under this prefix with a random name, served by GET /api/thumbnails/file/:name. */
export const CUSTOM_PREFIX = 'thumbnails/custom/';
export const CUSTOM_NAME = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.jpg$/;
export const fileUrl = (key: string | null | undefined): string | null =>
  key && key.startsWith(CUSTOM_PREFIX) ? `/api/thumbnails/file/${key.slice(CUSTOM_PREFIX.length)}` : null;

export interface FrameSource {
  key: string;
  trackId: string | null;
  startSec: number;
  endSec: number;
  /** Seconds of the take at the file's 0; null when the file is an export with its own timeline. */
  takeOffset: number | null;
}

export interface ThumbTarget {
  kind: ThumbKind;
  id: string;
  projectId: string;
  recordingId: string | null;
  name: string;
  current: string | null;
  source: FrameSource | null;
  aspect: ThumbAspect;
  /** An episode's sound file, for the episode image. */
  audio: { key: string; index: number; format: 'mp3' | 'm4a' | 'other' } | null;
}

const isId = (v: unknown): v is string => typeof v === 'string' && mongoose.Types.ObjectId.isValid(v);

type Id = mongoose.Types.ObjectId;
interface RecLean { _id: Id; projectId: Id; name: string; duration?: number; thumbnail?: string }
interface ExportLean { _id: Id; projectId: Id; recordingId: Id; name: string; kind?: string; status: string; format: string; durationSec?: number; files?: Array<{ key: string; contentType: string }>; thumbnail?: string }
interface ClipLean extends ClipRangeFields { _id: Id; projectId: Id; recordingId: Id; title: string; status: string; s3Key?: string; aspectRatio?: string; thumbnail?: string }

/** The take's main picture over its whole length, or null when it has none. */
async function takeSource(recordingId: string, fallbackSec = 0): Promise<FrameSource | null> {
  const track = await findClipSourceTrack(recordingId);
  if (!track?.s3Key) return null;
  const len = (track as { duration?: number }).duration || fallbackSec;
  return len > 0 ? { key: track.s3Key, trackId: String(track._id), startSec: 0, endSec: len, takeOffset: 0 } : null;
}

async function loadTake(id: string, userId: string, action: WorkspaceAction): Promise<ThumbTarget | null> {
  const rec = await Recording.findById(id).select('projectId name duration thumbnail').lean<RecLean>();
  if (!rec || !(await canInProject(userId, rec.projectId, action))) return null;
  return {
    kind: 'take', id, projectId: String(rec.projectId), recordingId: id, name: rec.name, current: rec.thumbnail ?? null,
    source: await takeSource(id, rec.duration), aspect: '16:9', audio: null,
  };
}

async function loadEdit(id: string, userId: string, action: WorkspaceAction): Promise<ThumbTarget | null> {
  const edit = await editFor<{ _id: Id; projectId: Id; recordingId: Id; name: string; thumbnail?: string }>(id, userId, action, 'name recordingId thumbnail');
  if (!edit) return null;
  const rid = String(edit.recordingId);
  return { kind: 'edit', id, projectId: String(edit.projectId), recordingId: rid, name: edit.name, current: edit.thumbnail ?? null, source: await takeSource(rid), aspect: '16:9', audio: null };
}

function audioOf(row: ExportLean): ThumbTarget['audio'] {
  const index = (row.files ?? []).findIndex((f) => f.contentType.startsWith('audio/'));
  if (index < 0) return null;
  return { key: (row.files ?? [])[index].key, index, format: row.format === 'mp3' ? 'mp3' : row.format === 'm4a' ? 'm4a' : 'other' };
}

async function loadExport(kind: 'export' | 'episode', id: string, userId: string, action: WorkspaceAction): Promise<ThumbTarget | null> {
  const row = await exportFor<ExportLean>(id, userId, action);
  if (!row) return null;
  const audioOnly = row.kind === 'audio';
  if ((kind === 'episode') !== audioOnly) return null;
  const rid = String(row.recordingId);
  const video = (row.files ?? []).find((f) => f.contentType.startsWith('video/'));
  const ready = row.status === 'ready' || row.status === 'completed';
  const source = ready && video && (row.durationSec ?? 0) > 0
    ? { key: video.key, trackId: null, startSec: 0, endSec: row.durationSec as number, takeOffset: null }
    : await takeSource(rid);
  return {
    kind, id, projectId: String(row.projectId), recordingId: rid, name: row.name, current: row.thumbnail ?? null,
    source, aspect: audioOnly ? '1:1' : '16:9', audio: audioOnly && ready ? audioOf(row) : null,
  };
}

const clipAspect = (a?: string): ThumbAspect => (a === '16:9' ? '16:9' : a === '1:1' || a === '4:5' ? '1:1' : '9:16');

async function loadClip(id: string, userId: string, action: WorkspaceAction): Promise<ThumbTarget | null> {
  const clip = await Clip.findById(id).select('projectId recordingId title status s3Key aspectRatio thumbnail startSec endSec adjustedStartSec adjustedEndSec').lean<ClipLean>();
  if (!clip || !(await canInProject(userId, clip.projectId, action))) return null;
  const cut = effectiveClip(clip);
  const rid = String(clip.recordingId);
  let source: FrameSource | null;
  if (clip.status === 'ready' && clip.s3Key) source = { key: clip.s3Key, trackId: null, startSec: 0, endSec: cut.endSec - cut.startSec, takeOffset: cut.startSec };
  else {
    const take = await takeSource(rid);
    source = take ? { ...take, startSec: cut.startSec, endSec: Math.min(take.endSec, cut.endSec) } : null;
  }
  return { kind: 'clip', id, projectId: String(clip.projectId), recordingId: rid, name: clip.title, current: clip.thumbnail ?? null, source, aspect: clipAspect(clip.aspectRatio), audio: null };
}

/** The target when the person may do `action` to it, else null (not found and not theirs look the same). */
export async function loadTarget(kind: ThumbKind, id: unknown, userId: string, action: WorkspaceAction): Promise<ThumbTarget | null> {
  if (!isId(id)) return null;
  if (kind === 'take') return loadTake(id, userId, action);
  if (kind === 'edit') return loadEdit(id, userId, action);
  if (kind === 'clip') return loadClip(id, userId, action);
  return loadExport(kind, id, userId, action);
}

/** What ffmpeg should open for a stored file: a signed link, or the local copy for old uploads. Null when it is nowhere. */
export async function mediaInput(key: string): Promise<string | null> {
  if ((await streamService.getR2FileInfo(key)).exists) return getPresignedDownloadUrl(key, 3600);
  return streamService.resolveLocalPath(key);
}

/** Speech stretches longer gaps than this are split. */
const TALK_GAP_SEC = 0.7;

/** Shot changes and speech on the samples' clock, when the source is on the take's clock. */
export async function scoreContext(target: ThumbTarget): Promise<ScoreContext> {
  const src = target.source;
  if (!src || src.takeOffset === null || !target.recordingId) return {};
  const [shots, words] = await Promise.all([
    src.trackId ? TrackShots.findOne({ trackId: src.trackId, status: 'ready' }).select('cuts').lean<{ cuts?: number[] }>() : null,
    captionWordsFor(target.recordingId),
  ]);
  const talks: Array<{ start: number; end: number }> = [];
  for (const w of words) {
    const last = talks[talks.length - 1];
    if (last && w.start - last.end <= TALK_GAP_SEC) last.end = Math.max(last.end, w.end);
    else talks.push({ start: w.start, end: w.end });
  }
  const off = src.takeOffset;
  return { cuts: (shots?.cuts ?? []).map((c) => c - off), talks: talks.map((k) => ({ start: k.start - off, end: k.end - off })) };
}

/** Points the target at its new cover; a previous cover made here is deleted. */
export async function setCover(target: ThumbTarget, key: string): Promise<void> {
  const update = { $set: { thumbnail: key } };
  // A take's public poster name is renewed with the picture (services/posterUrl.ts).
  if (target.kind === 'take') await Recording.updateOne({ _id: target.id }, { ...update, $unset: POSTER_RESET });
  else if (target.kind === 'edit') await Edit.updateOne({ _id: target.id }, update);
  else if (target.kind === 'clip') await Clip.updateOne({ _id: target.id }, update);
  else await Export.updateOne({ _id: target.id }, update);
  if (target.current && target.current !== key && target.current.startsWith(CUSTOM_PREFIX)) {
    const gone = await deleteObject(target.current);
    if (!gone) logger.warn('Old thumbnail not deleted', { key: target.current });
  }
}
