import fs from 'fs';
import type { ResolvedBookends } from '../../utils/bookendRules';
import os from 'os';
import path from 'path';
import mongoose from 'mongoose';
import { Export, Project, type IExportFile } from '../../models/Project';
import { getIOSafe } from '../socketService';
import { logger } from '../../utils/logger';
import { track } from '../analytics/track';
import { noteActivation } from '../onboarding/activation';
import { deleteExportFiles } from './storage';
import { ownCover } from '../thumbnails/coverKey';
import { deleteObject } from '../r2Service';
import { notifyExportEnded } from '../notifyEvents';
import { purgeLinksOfExports } from '../review/reviewCleanup';
import { purgePackages } from '../lms/store';

/**
 * The Export rows: what the API shows of one, the moves between states, and
 * removing exports together with their stored files. The row is the source of
 * truth for an export's state; the socket message is only a nudge.
 */

export type ExportStatus = 'queued' | 'rendering' | 'ready' | 'error' | 'cancelled';
export const ACTIVE_STATUSES = ['queued', 'rendering'] as const;
/** One person's exports rendering at once, and waiting or rendering in all. */
export const MAX_RENDERING_PER_USER = 2;
export const MAX_ACTIVE_PER_USER = 5;
/** A rendering export whose worker has not written for this long has lost its worker. */
export const STALE_MS = 20_000;

/**
 * Takes the export for one worker run: a queued one, or a rendering one whose
 * worker has gone quiet. One query, so two workers can never both hold it.
 */
export async function claimExport(exportId: string, claim: string): Promise<ExportRow | null> {
  const quiet = new Date(Date.now() - STALE_MS);
  return Export.findOneAndUpdate(
    { _id: exportId, $or: [{ status: 'queued' }, { status: 'rendering', heartbeatAt: { $lt: quiet } }, { status: 'rendering', heartbeatAt: { $exists: false } }] },
    { $set: { status: 'rendering', claim, heartbeatAt: new Date() } },
    { new: true },
  ).select('+subtitleCues').lean<ExportRow>();
}

/** What the finished file measures. `reached` is false when the target could not be met without distortion. */
export interface ExportLoudness { target: number; integrated: number; truePeak: number; reached?: boolean }

export interface ExportRow {
  _id: mongoose.Types.ObjectId; projectId: mongoose.Types.ObjectId; editId?: mongoose.Types.ObjectId; recordingId: mongoose.Types.ObjectId;
  userId?: mongoose.Types.ObjectId; name: string; format: string; resolution?: string; status: string; kind?: ExportKind;
  rev?: number; doc?: unknown; docHash?: string; progress?: number; etaSec?: number; sizeBytes?: number; durationSec?: number; skipped?: string[]; error?: string;
  files?: IExportFile[]; loudness?: ExportLoudness; jobId?: string; claim?: string; recoveries?: number;
  startedAt?: Date; heartbeatAt?: Date; readyAt?: Date; createdAt: Date; updatedAt: Date;
  fps?: number; range?: { from: number; to: number }; at?: number; gifWidth?: number; preset?: string; codec?: string; quality?: string;
  takeChapters?: Array<{ startSec: number; title: string }>; chapters?: Array<{ start: number; title: string }>;
  withMedia?: boolean;
  subtitles?: { sidecar: boolean; track: boolean; language?: string }; subtitleCues?: Array<{ start: number; end: number; text: string; speaker?: string }>;
  bookends?: ResolvedBookends; bookendAt?: number;
}

export type ExportKind = 'video' | 'audio' | 'tracks' | 'still' | 'gif' | 'timeline';

export interface ExportView {
  id: string; editId: string | null; recordingId: string; name: string; kind: ExportKind; format: string; resolution?: string;
  /** Frame rate (absent: 30, every export from before it could be chosen); part of the edit (EDITED seconds); a still's time; a GIF's width; the preset it was made with. */
  fps?: number; range?: { from: number; to: number }; at?: number; gifWidth?: number; preset?: string;
  /** A video's codec and quality (absent: H.264, standard). */
  codec?: string; quality?: string;
  /** Chapters written into the file, seconds of the file. */
  chapters?: Array<{ start: number; title: string }>;
  /** Captions asked for as files next to the export, and as a track inside the MP4. */
  subtitles?: { sidecar: boolean; track: boolean };
  /** A timeline export with the original media copied into it. */
  withMedia?: boolean;
  rev: number; status: ExportStatus; progress: number; etaSec?: number; sizeBytes?: number; durationSec?: number; skipped?: string[]; error?: string;
  /** Fingerprint of the document the export was made from; absent on exports made before it was kept. */
  docHash?: string;
  files?: Array<{ name: string; sizeBytes: number; personId?: string }>; loudness?: ExportLoudness;
  /** The intro and outro it was made with (names only), and where the edit starts in the file once ready. */
  bookends?: { intro?: string; outro?: string; at?: number };
  createdAt: string; readyAt?: string;
}

const LEGACY: Record<string, ExportStatus> = { pending: 'queued', processing: 'rendering', completed: 'ready' };
export const statusOf = (row: Pick<ExportRow, 'status'>): ExportStatus => LEGACY[row.status] ?? (row.status as ExportStatus);

export function viewOf(row: ExportRow): ExportView {
  const status = statusOf(row);
  return {
    id: String(row._id), editId: row.editId ? String(row.editId) : null, recordingId: String(row.recordingId), name: row.name,
    kind: row.kind ?? (row.format === 'mp4' || row.format === 'mov' || row.format === 'webm' ? 'video' : 'audio'), format: row.format,
    ...(row.resolution ? { resolution: row.resolution } : {}),
    ...(row.fps ? { fps: row.fps } : {}), ...(row.range ? { range: { from: row.range.from, to: row.range.to } } : {}),
    ...(typeof row.at === 'number' ? { at: row.at } : {}), ...(row.gifWidth ? { gifWidth: row.gifWidth } : {}), ...(row.preset ? { preset: row.preset } : {}),
    ...(row.withMedia ? { withMedia: true } : {}), ...(row.codec ? { codec: row.codec } : {}), ...(row.quality ? { quality: row.quality } : {}),
    ...(row.subtitles ? { subtitles: { sidecar: Boolean(row.subtitles.sidecar), track: Boolean(row.subtitles.track) } } : {}),
    ...(status === 'ready' && row.chapters?.length ? { chapters: row.chapters.map((c) => ({ start: c.start, title: c.title })) } : {}),
    rev: row.rev ?? 1, ...(row.docHash ? { docHash: row.docHash } : {}), status, progress: status === 'ready' ? 1 : Math.min(1, Math.max(0, row.progress ?? 0)),
    ...(status === 'rendering' && typeof row.etaSec === 'number' ? { etaSec: row.etaSec } : {}),
    ...(typeof row.sizeBytes === 'number' ? { sizeBytes: row.sizeBytes } : {}),
    ...(typeof row.durationSec === 'number' ? { durationSec: row.durationSec } : {}),
    ...(row.skipped?.length ? { skipped: row.skipped } : {}),
    ...(status === 'error' ? { error: row.error ?? 'The export could not be finished. Try again.' } : {}),
    ...(status === 'ready' && row.files?.length ? { files: row.files.map((f) => ({ name: f.name, sizeBytes: f.sizeBytes, ...(f.personId ? { personId: f.personId } : {}) })) } : {}),
    ...(row.loudness ? { loudness: row.loudness } : {}),
    ...(row.bookends ? { bookends: { ...(row.bookends.intro ? { intro: row.bookends.intro.name } : {}), ...(row.bookends.outro ? { outro: row.bookends.outro.name } : {}), ...(typeof row.bookendAt === 'number' ? { at: row.bookendAt } : {}) } } : {}),
    createdAt: row.createdAt.toISOString(), ...(row.readyAt ? { readyAt: row.readyAt.toISOString() } : {}),
  };
}

/** Where an export keeps its files while it renders. Removed when it ends, however it ends. */
export const EXPORT_TMP = path.join(os.tmpdir(), 'cue-exports');
export const workDirOf = (exportId: string): string => path.join(EXPORT_TMP, exportId.replace(/[^\w-]/g, ''));
export function removeWorkDir(exportId: string): void {
  try { fs.rmSync(workDirOf(exportId), { recursive: true, force: true }); } catch (error) {
    logger.warn('Export work folder not removed', { exportId, error: (error as Error).message });
  }
}

// Exports rendering in this process, so a cancel stops ffmpeg at once.
const running = new Map<string, AbortController>();
export function registerRun(exportId: string): AbortController | null {
  if (running.has(exportId)) return null;
  const control = new AbortController();
  running.set(exportId, control);
  return control;
}
export const unregisterRun = (exportId: string): void => { running.delete(exportId); };
export const isRunningHere = (exportId: string): boolean => running.has(exportId);
export const runningHere = (): number => running.size;

/** Tells the owner's open tabs (best effort; the REST status is what counts). */
export function emitExport(row: ExportRow): void {
  if (!row.userId) return;
  try {
    const v = viewOf(row);
    getIOSafe()?.to(`user:${row.userId}`).emit('export-progress', {
      exportId: v.id, editId: v.editId, kind: v.kind, status: v.status, progress: v.progress,
      ...(v.etaSec !== undefined ? { etaSec: v.etaSec } : {}), ...(v.error ? { error: v.error } : {}), ...(v.skipped ? { skipped: v.skipped } : {}),
    });
  } catch { /* sockets not started (worker-only boot) */ }
}

/** Progress and the worker's sign of life. False when the export is no longer rendering (cancelled or deleted): the worker stops. */
export async function saveProgress(exportId: string, claim: string, progress: number, etaSec: number | undefined): Promise<boolean> {
  const row = await Export.findOneAndUpdate(
    { _id: exportId, status: 'rendering', claim },
    { $set: { progress, heartbeatAt: new Date(), ...(etaSec !== undefined ? { etaSec } : {}) } },
    { new: true },
  ).select('-doc').lean<ExportRow>();
  if (row) emitExport(row);
  return Boolean(row);
}

/** Ends an export that is still queued or rendering. Null when it had already ended or is gone. */
export async function endExport(exportId: string, status: 'ready' | 'error' | 'cancelled', fields: Record<string, unknown> = {}, claim?: string): Promise<ExportRow | null> {
  const row = await Export.findOneAndUpdate(
    { _id: exportId, status: { $in: ACTIVE_STATUSES }, ...(claim ? { claim } : {}) },
    { $set: { status, ...fields, ...(status === 'ready' ? { progress: 1, readyAt: new Date() } : {}) }, $unset: { activeKey: '', etaSec: '' } },
    { new: true },
  ).select('-doc').lean<ExportRow>();
  if (row) emitExport(row);
  if (row && status === 'ready') {
    noteActivation(row.userId, 'firstExportAt');
    track(row.userId, 'export_finished', {}, { dedupeKey: String(row._id) });
  }
  // The inbox hears once the row says so; a cancel is the person's own doing and says nothing.
  if (row && status !== 'cancelled') void notifyExportEnded(row, status, row.error);
  // A "Send for review" preview gets its review link once ready (services/review/reviewPreview.ts).
  if (row && status === 'ready') void import('../review/reviewPreview').then((m) => m.shareReviewPreview(row._id));
  return row;
}

/** Cancels an export: the row first, then ffmpeg when it is rendering here (a worker elsewhere sees the row at its next progress save). */
export async function cancelExport(exportId: string): Promise<ExportRow | null> {
  const row = await endExport(exportId, 'cancelled');
  running.get(exportId)?.abort();
  if (row && !running.has(exportId)) removeWorkDir(exportId);
  return row;
}

/**
 * Deletes exports and their stored files: stops the ones still rendering,
 * removes the files, then the rows. Used when an export, its edit, its
 * recording or the account is deleted. Returns how many rows went.
 */
export async function purgeExports(filter: Record<string, unknown>): Promise<number> {
  const rows = await Export.find(filter).select('files url status projectId thumbnail').lean<Array<ExportRow & { thumbnail?: string }>>();
  for (const row of rows) {
    const id = String(row._id);
    if ((ACTIVE_STATUSES as readonly string[]).includes(row.status)) await cancelExport(id);
    await deleteExportFiles((row.files ?? []).map((f) => f.key));
    // A cover made for it in the thumbnail designer is its own file too.
    const cover = ownCover(row.thumbnail);
    if (cover && !(await deleteObject(cover))) logger.warn('Export cover not deleted', { key: cover });
    if (!running.has(id)) removeWorkDir(id);
  }
  if (rows.length === 0) return 0;
  const ids = rows.map((r) => r._id);
  await purgeLinksOfExports(ids);
  // Export for LMS packages made from them: zips deleted, streamed links stop (services/lms/).
  await purgePackages({ source: 'export', exportId: { $in: ids } });
  await Export.deleteMany({ _id: { $in: ids } });
  await Project.updateMany({ exports: { $in: ids } }, { $pull: { exports: { $in: ids } } });
  return rows.length;
}
