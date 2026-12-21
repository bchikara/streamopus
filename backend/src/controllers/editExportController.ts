import { editedLength, type ClipTiming } from '../utils/clipTime';
import { Request, Response } from 'express';
import mongoose from 'mongoose';
import { Export } from '../models/Project';
import { enqueueExport } from '../queues/editExportQueue';
import { buildEditSource, ownedRecording } from '../services/editSource';
import { addedSources, sanitizeForTake, sourceIdsOf } from '../services/editSources';
import { mayShareFromShow, previewRequest, type ReviewShareAsk } from '../services/review/reviewPreview';
import { ACTIVE_STATUSES, cancelExport, MAX_ACTIVE_PER_USER, purgeExports, statusOf, viewOf, type ExportRow } from '../services/export/exportStore';
import { planSources, seatsOf, type PlanSource } from '../services/export/planTimeline';
import { fourKGate } from '../services/export/fourK';
import { fillPictureSizes } from '../services/export/trackSizes';
import { exportOptions, optionsKey, sourceRate, type ExportOptions } from '../services/export/exportOptions';
import { availableCodecs, containerOf } from '../services/export/codecs';
import { proCodecGate, refuseProCodec } from '../services/export/proCodecLimits';
import { ChapterSet } from '../models/Chapter';
import { getPresignedDownloadUrl } from '../services/r2Service';
import { chaptersFileName, contentDisposition, podcastChapters, PODCAST_CHAPTERS_TYPE } from '../services/export/podcastChapters';
import { docHashOf } from '../utils/docHash';
import { logger } from '../utils/logger';
import { recordActivity } from '../services/activity';
import { approvalStatuses, downloadAllowed, isApproved } from '../services/approvals/gates';
import { LOCKED_MESSAGE } from '../utils/approvalRules';
import type { EditDoc } from '../utils/editSchema';
import { actionFor, editFor, exportFor } from '../services/workspaceAccess';
import type { WorkspaceAction } from '../utils/workspaceRoles';
import { readChoice, type ResolvedBookends } from '../utils/bookendRules';
import { BookendError, resolveBookends } from '../services/bookends/showBookends';

/**
 * The editor's exports over REST (owner only): start one, follow it, download
 * it, cancel it, delete it. Rendering is done by queues/editExportQueue.ts.
 * Anything that is not the caller's answers 404, so ids cannot be probed.
 */

const KINDS = ['video', 'audio', 'tracks', 'still', 'gif', 'timeline'] as const;
const TIMELINE_FORMATS = ['fcpxml', 'xml'] as const;
const RESOLUTIONS = ['720p', '1080p', '4k'] as const;
const AUDIO_FORMATS = ['wav', 'mp3', 'm4a'] as const;
const LINK_SEC = 3600;
const LIST_LIMIT = 50;

type Kind = (typeof KINDS)[number];
interface EditLean { _id: mongoose.Types.ObjectId; projectId: mongoose.Types.ObjectId; recordingId: mongoose.Types.ObjectId; name: string; timeline: unknown; rev?: number }

const notFound = (res: Response) => { res.status(404).json({ success: false, message: 'Not found' }); };
const userIdOf = (req: Request) => String(req.user?.userId);
const validId = (v: unknown): v is string => typeof v === 'string' && mongoose.Types.ObjectId.isValid(v);
const oneOf = <T extends string>(v: unknown, options: readonly T[]): T | null => (options.includes(v as T) ? (v as T) : null);

/** The edit when the caller may do `action` in its show's workspace (services/workspaceAccess.ts). */
const ownedEdit = (id: unknown, userId: string, action: WorkspaceAction): Promise<EditLean | null> => editFor<EditLean>(id, userId, action);

/** The export when the caller may do `action` in its show's workspace; exports are shared with the show like its edits. */
const ownedExport = (id: unknown, userId: string, action: WorkspaceAction, withDoc = false): Promise<ExportRow | null> => exportFor<ExportRow>(id, userId, action, withDoc);

interface Asked { kind: Kind; resolution?: string; format: 'mp4' | 'mov' | 'webm' | 'wav' | 'mp3' | 'm4a' | 'png' | 'gif' | 'fcpxml' | 'xml' }

/** What the body asks for, or the reason it cannot be used. */
function asked(body: Record<string, unknown>): Asked | string {
  const kind = oneOf(body.kind, KINDS);
  if (!kind) return 'Choose what to export: video, audio or separate tracks.';
  if (kind === 'video' || kind === 'still') {
    const resolution = body.resolution === undefined ? '1080p' : oneOf(body.resolution, RESOLUTIONS);
    return resolution ? { kind, resolution, format: kind === 'still' ? 'png' : 'mp4' } : 'Choose 720p, 1080p or 4K.';
  }
  if (kind === 'gif') return { kind, format: 'gif' };
  if (kind === 'timeline') {
    const format = body.timelineFormat === undefined ? 'fcpxml' : oneOf(body.timelineFormat, TIMELINE_FORMATS);
    return format ? { kind, format } : 'Choose FCPXML (Final Cut Pro, DaVinci Resolve) or XML (Premiere Pro).';
  }
  if (kind === 'audio') {
    const format = body.audioFormat === undefined ? 'mp3' : oneOf(body.audioFormat, AUDIO_FORMATS);
    return format ? { kind, format } : 'Choose WAV, MP3 or M4A.';
  }
  return { kind, format: 'mp4' };
}

/**
 * POST /api/edits/:id/exports {kind, resolution?, audioFormat?, rev?}: start an export of the edit as it is saved now.
 * With `rev` (the revision the editor just saved) it is refused when the stored edit is a different one, so what is
 * exported is what was on screen.
 */
export const createExport = async (req: Request, res: Response): Promise<void> => {
  try {
    const userId = userIdOf(req);
    const edit = await ownedEdit(req.params.id, userId, actionFor(req));
    const recording = edit && await ownedRecording(String(edit.recordingId), userId, actionFor(req));
    if (!edit || !recording) { notFound(res); return; }
    const want = asked((req.body ?? {}) as Record<string, unknown>);
    if (typeof want === 'string') { res.status(400).json({ success: false, message: want }); return; }
    const askedRev = (req.body as { rev?: unknown } | undefined)?.rev;
    if (typeof askedRev === 'number' && askedRev !== (edit.rev ?? 1)) {
      res.status(409).json({ success: false, code: 'rev', message: 'This edit was changed somewhere else while the export was starting. Reload the editor, then export.' });
      return;
    }
    const viewer = { userId, keep: sourceIdsOf(edit.timeline) };
    const clean = await sanitizeForTake(edit.timeline, recording, viewer);
    if (!clean.ok) { res.status(409).json({ success: false, message: clean.message }); return; }
    const sources = planSources(await buildEditSource(recording), await addedSources(clean.doc, recording, viewer));
    if (want.kind === 'video' || want.kind === 'still' || want.kind === 'gif') {
      if (!sources.some((src) => src.still || seatsOf(src, clean.doc).some((s) => s.trackId))) { res.status(409).json({ success: false, message: 'This take has no picture. Export it as audio instead.' }); return; }
      const sharp = want.resolution === '4k' ? await sharpness(sources, clean.doc) : null;
      if (sharp && !sharp.ok) { res.status(409).json({ success: false, message: sharp.why }); return; }
    }
    const options = optionsFor(req.body ?? {}, want, clean.doc.clips, sources);
    if (typeof options === 'string') { res.status(400).json({ success: false, message: options }); return; }
    if (options.codec && !(await availableCodecs()).includes(options.codec)) { res.status(409).json({ success: false, message: 'This server cannot make that kind of file right now. Choose H.264 (MP4).' }); return; }
    // The plan that pays for the show (its workspace owner's), never the caller's or the edit author's.
    const planWhy = await refuseProCodec(edit.projectId, options.codec);
    if (planWhy) { res.status(403).json({ success: false, code: 'plan', message: planWhy }); return; }
    // The file type follows the codec: MP4 for H.264 and HEVC, MOV for ProRes and DNxHR, WebM for VP9.
    if (want.kind === 'video' || (want.kind === 'tracks' && options.codec)) want.format = containerOf(options.codec);
    const extra = optionsKey(options);
    // A review preview (services/review/reviewPreview.ts) never joins an ordinary export of the same settings.
    // Only createReviewPreview sets this (a checked, server-made value); a client's `forReview` in the body is ignored.
    const forReview = (res.locals.reviewShare as ReviewShareAsk | undefined) ?? null;
    const activeKey = [edit._id, want.kind, want.resolution ?? '', want.format, ...(extra.replace(/:/g, '') ? [extra] : []), ...(forReview ? ['review'] : [])].join(':');
    const running = await Export.findOne({ activeKey }).select('-doc').lean<ExportRow>();
    if (running) { res.status(200).json({ success: true, export: viewOf(running), alreadyRunning: true }); return; }
    if ((await Export.countDocuments({ userId, status: { $in: ACTIVE_STATUSES } })) >= MAX_ACTIVE_PER_USER) {
      res.status(429).json({ success: false, message: `You have ${MAX_ACTIVE_PER_USER} exports in progress. Wait for one to finish, or cancel one.` });
      return;
    }
    const takeChapters = options.chapters ? await chaptersOf(String(recording._id), clean.doc.sources ?? []) : [];
    const bookends = await exportBookends(req.body?.bookends, want.kind, options, String(edit.projectId), userId);
    if (typeof bookends === 'string') { res.status(400).json({ success: false, message: bookends }); return; }
    const made = await insertExport(userId, edit, clean.doc, want, activeKey, { ...options, ...(bookends ? { bookends } : {}), ...(forReview ? { reviewShare: forReview } : {}) }, takeChapters);
    if (!made.already) void recordActivity({ actorId: userId, action: 'export.created', target: { kind: 'export', id: made.row._id, name: edit.name }, where: { projectId: edit.projectId }, detail: [want.kind, want.resolution, want.format].filter(Boolean).join(' ') });
    res.status(made.already ? 200 : 202).json({ success: true, export: viewOf(made.row), ...(made.already ? { alreadyRunning: true } : {}) });
  } catch (error) {
    if (error instanceof BookendError) { res.status(error.status).json({ success: false, message: error.message }); return; }
    logger.error('createExport failed', error as Error);
    res.status(500).json({ success: false, message: 'Could not start the export' });
  }
};

/**
 * The show's intro and outro for a whole audio or video export (services/bookends/showBookends.ts), copied
 * onto the row now; `body.bookends` picks the show's (default), none, or other files. Null: none apply.
 */
async function exportBookends(raw: unknown, kind: Kind, o: ExportOptions, projectId: string, userId: string): Promise<ResolvedBookends | null | string> {
  if ((kind !== 'audio' && kind !== 'video') || o.range) return null;
  const choice = readChoice(raw);
  if (typeof choice === 'string') return choice;
  return resolveBookends(projectId, userId, choice);
}

/** 4K or why not, after reading the sizes of pictures that have none stored (takes recorded in Cue). */
async function sharpness(sources: PlanSource[], doc: EditDoc) {
  await fillPictureSizes(sources, doc);
  return fourKGate(sources, doc);
}

/**
 * GET /api/edits/:id/exports/sharpness: whether the saved edit can be exported in 4K, with the reason when not
 * (`{ fourK: { ok, why? }, codecs, locked, lockedWhy? }`, codecs: what this server's ffmpeg can make, services/export/codecs.ts;
 * locked: codecs the edit owner's plan does not include, services/export/proCodecLimits.ts). Reads and keeps picture sizes not known yet, so the export sheet asks it once when opened.
 */
export const getExportSharpness = async (req: Request, res: Response): Promise<void> => {
  try {
    const userId = userIdOf(req);
    const edit = await ownedEdit(req.params.id, userId, actionFor(req));
    const recording = edit && await ownedRecording(String(edit.recordingId), userId, actionFor(req));
    if (!edit || !recording) { notFound(res); return; }
    const viewer = { userId, keep: sourceIdsOf(edit.timeline) };
    const clean = await sanitizeForTake(edit.timeline, recording, viewer);
    if (!clean.ok) { res.status(409).json({ success: false, message: clean.message }); return; }
    const sources = planSources(await buildEditSource(recording), await addedSources(clean.doc, recording, viewer));
    const gate = await proCodecGate(edit.projectId);
    res.json({ success: true, fourK: await sharpness(sources, clean.doc), codecs: await availableCodecs(), locked: gate.locked, ...(gate.why ? { lockedWhy: gate.why } : {}) });
  } catch (error) {
    logger.error('getExportSharpness failed', error as Error);
    res.status(500).json({ success: false, message: 'Could not check the picture sizes' });
  }
};

/** The export's options (exportOptions.ts) against the edit's length and its fastest source. */
function optionsFor(body: Record<string, unknown>, want: Asked, clips: ClipTiming[], sources: PlanSource[]): ExportOptions | string {
  const length = clips.reduce((sum, c) => sum + editedLength(c), 0);
  return exportOptions(body, want.kind, length, sourceRate(sources), want.format);
}

/**
 * The chapters of the take and of every added source as they are now, on the edit's SOURCE axis (an added source's
 * moved to its slot), kept with the export so later changes do not alter it.
 */
async function chaptersOf(recordingId: string, added: ReadonlyArray<{ id: string; at: number }> = []): Promise<Array<{ startSec: number; title: string }>> {
  const slots = [{ id: recordingId, at: 0 }, ...added.filter((s) => validId(s.id))];
  const sets = await ChapterSet.find({ recordingId: { $in: slots.map((s) => s.id) } }).select('recordingId chapters').lean<Array<{ recordingId: unknown; chapters?: Array<{ startSec: number; title: string }> }>>();
  return slots.flatMap((s) => (sets.find((x) => String(x.recordingId) === s.id)?.chapters ?? []).map((c) => ({ startSec: s.at + c.startSec, title: c.title })));
}

/** The fingerprint of the edit's stored document, the same one GET and PUT /api/edits/:id answer with. */
const storedHash = (edit: EditLean): string => docHashOf({ ...(edit.timeline as Record<string, unknown>), people: (edit.timeline as { people?: unknown }).people ?? {} });

/** Inserts and queues the export. Two requests at the same moment end with one export: the unique activeKey refuses the second insert. */
async function insertExport(userId: string, edit: EditLean, doc: unknown, want: Asked, activeKey: string, o: ExportOptions & { bookends?: ResolvedBookends; reviewShare?: ReviewShareAsk } = {}, takeChapters: Array<{ startSec: number; title: string }> = []): Promise<{ row: ExportRow; already: boolean }> {
  try {
    const created = await Export.create({
      projectId: edit.projectId, editId: edit._id, recordingId: edit.recordingId, userId, name: edit.name, format: want.format,
      ...(want.resolution ? { resolution: want.resolution } : {}), status: 'queued', kind: want.kind, rev: edit.rev ?? 1, doc, docHash: storedHash(edit), progress: 0, activeKey,
      ...(o.fps ? { fps: o.fps } : {}), ...(o.range ? { range: o.range } : {}), ...(o.at !== undefined ? { at: o.at } : {}), ...(o.gifWidth ? { gifWidth: o.gifWidth } : {}),
      ...(o.preset ? { preset: o.preset } : {}), ...(o.withMedia ? { withMedia: true } : {}), ...(takeChapters.length ? { takeChapters } : {}),
      ...(o.codec ? { codec: o.codec } : {}), ...(o.quality ? { quality: o.quality } : {}), ...(o.bookends ? { bookends: o.bookends } : {}), ...(o.reviewShare ? { reviewShare: o.reviewShare } : {}),
      ...(o.subtitles ? { subtitles: { sidecar: o.subtitles.sidecar, track: o.subtitles.track, ...(o.subtitles.language ? { language: o.subtitles.language } : {}) }, subtitleCues: o.subtitles.cues } : {}),
    });
    try {
      await enqueueExport(String(created._id), userId);
    } catch (error) {
      await Export.deleteOne({ _id: created._id });
      throw error;
    }
    return { row: created.toObject() as unknown as ExportRow, already: false };
  } catch (error) {
    if ((error as { code?: number }).code !== 11000) throw error;
    const row = await Export.findOne({ activeKey }).select('-doc').lean<ExportRow>();
    if (!row) throw error;
    return { row, already: true };
  }
}

/** GET /api/edits/:id/exports: the edit's exports, newest first. */
export const listExports = async (req: Request, res: Response): Promise<void> => {
  try {
    const edit = await ownedEdit(req.params.id, userIdOf(req), actionFor(req));
    if (!edit) { notFound(res); return; }
    const rows = await Export.find({ editId: edit._id }).select('-doc').sort({ createdAt: -1 }).limit(LIST_LIMIT).lean<ExportRow[]>();
    const approvals = await approvalStatuses('export', rows.map((r) => r._id as mongoose.Types.ObjectId));
    res.json({ success: true, exports: rows.map((r) => ({ ...viewOf(r), approval: approvals.get(String(r._id)) ?? 'draft' })) });
  } catch (error) {
    logger.error('listExports failed', error as Error);
    res.status(500).json({ success: false, message: 'Could not load the exports' });
  }
};

/** GET /api/exports/:id: one export's state. */
export const getExport = async (req: Request, res: Response): Promise<void> => {
  try {
    const row = await ownedExport(req.params.id, userIdOf(req), actionFor(req));
    if (!row) { notFound(res); return; }
    res.json({ success: true, export: viewOf(row) });
  } catch (error) {
    logger.error('getExport failed', error as Error);
    res.status(500).json({ success: false, message: 'Could not load the export' });
  }
};

/**
 * GET /api/exports/:id/download: links that save the finished files under
 * their names, good for an hour. A video or audio export has one file; a
 * separate-tracks export has one per person. `?redirect=1` (with `&file=<n>`
 * for tracks) answers with a redirect to the file instead of JSON.
 */
export const downloadExport = async (req: Request, res: Response): Promise<void> => {
  try {
    const row = await ownedExport(req.params.id, userIdOf(req), actionFor(req));
    if (!row) { notFound(res); return; }
    const files = row.files ?? [];
    if (statusOf(row) !== 'ready' || files.length === 0) { res.status(409).json({ success: false, message: 'This export is not ready yet.' }); return; }
    const gate = await downloadAllowed(userIdOf(req), row);
    if (!gate.ok) { res.status(gate.status).json({ success: false, code: 'approval-required', message: gate.message }); return; }
    void recordActivity({ actorId: userIdOf(req), action: 'export.downloaded', target: { kind: 'export', id: row._id, name: row.name }, where: { projectId: row.projectId } });
    if (req.query.redirect === '1') {
      const file = files[Number(req.query.file ?? 0)] ?? files[0];
      res.redirect(302, await getPresignedDownloadUrl(file.key, LINK_SEC, file.name));
      return;
    }
    const links = await Promise.all(files.map(async (f) => ({
      name: f.name, url: await getPresignedDownloadUrl(f.key, LINK_SEC, f.name), sizeBytes: f.sizeBytes, ...(f.personId ? { personId: f.personId } : {}),
    })));
    res.json({ success: true, files: links, expiresInSec: LINK_SEC });
  } catch (error) {
    logger.error('downloadExport failed', error as Error);
    res.status(500).json({ success: false, message: 'Could not get the download' });
  }
};

/**
 * GET /api/exports/:id/chapters.json: the chapters written into a finished file as a Podcasting 2.0
 * chapters file (application/json+chapters, version 1.2.0), saved next to the file's name. 409 when
 * the export is not ready or has no chapters.
 */
export const downloadExportChapters = async (req: Request, res: Response): Promise<void> => {
  try {
    const row = await ownedExport(req.params.id, userIdOf(req), actionFor(req));
    if (!row) { notFound(res); return; }
    if (statusOf(row) !== 'ready' || !row.chapters?.length) { res.status(409).json({ success: false, message: 'This export has no chapters.' }); return; }
    const fileName = row.files?.[0]?.name ?? `${row.name}.${row.format}`;
    const body = podcastChapters(row.chapters, { durationSec: row.durationSec, title: row.name, fileName });
    res.setHeader('Content-Type', `${PODCAST_CHAPTERS_TYPE}; charset=utf-8`);
    res.setHeader('Content-Disposition', contentDisposition(chaptersFileName(fileName)));
    res.send(JSON.stringify(body, null, 2));
  } catch (error) {
    logger.error('downloadExportChapters failed', error as Error);
    res.status(500).json({ success: false, message: 'Could not make the chapters file' });
  }
};

/** POST /api/exports/:id/cancel: stop an export that is waiting or rendering. Cancelling one that already ended changes nothing. */
export const cancelExportRequest = async (req: Request, res: Response): Promise<void> => {
  try {
    const row = await ownedExport(req.params.id, userIdOf(req), actionFor(req));
    if (!row) { notFound(res); return; }
    const cancelled = await cancelExport(String(row._id));
    res.json({ success: true, export: viewOf(cancelled ?? ((await ownedExport(req.params.id, userIdOf(req), actionFor(req))) ?? row)) });
  } catch (error) {
    logger.error('cancelExport failed', error as Error);
    res.status(500).json({ success: false, message: 'Could not cancel the export' });
  }
};

/** DELETE /api/exports/:id: remove an export and its stored files (stopping it first when it is still rendering). */
export const deleteExport = async (req: Request, res: Response): Promise<void> => {
  try {
    const row = await ownedExport(req.params.id, userIdOf(req), actionFor(req));
    if (!row) { res.status(404).json({ success: false, message: 'Export not found' }); return; }
    if (await isApproved('export', row._id)) { res.status(409).json({ success: false, code: 'approved', message: LOCKED_MESSAGE }); return; }
    await purgeExports({ _id: row._id });
    void recordActivity({ actorId: userIdOf(req), action: 'export.deleted', target: { kind: 'export', id: row._id, name: row.name }, where: { projectId: row.projectId } });
    res.status(200).json({ success: true, message: 'Export deleted successfully' });
  } catch (error) {
    logger.error('deleteExport error', error as Error);
    res.status(500).json({ success: false, message: 'Failed to delete export' });
  }
};

/** POST /api/edits/:id/review-preview {rev?, access?, expiresInDays?}: the preview preset through createExport, its review link made when ready. */
export const createReviewPreview = async (req: Request, res: Response): Promise<void> => {
  const asked = previewRequest(req);
  if (!asked.ok) { res.status(400).json({ success: false, message: asked.message }); return; }
  try {
    const edit = await ownedEdit(req.params.id, userIdOf(req), 'edit');
    if (!edit) { notFound(res); return; }
    if (!(await mayShareFromShow(userIdOf(req), edit.projectId))) { res.status(403).json({ success: false, message: 'Only members of the workspace can send work out for review.' }); return; }
  } catch (error) {
    logger.error('createReviewPreview check failed', error as Error);
    res.status(500).json({ success: false, message: 'Could not start the preview' });
    return;
  }
  req.body = asked.body;
  res.locals.reviewShare = asked.share;
  return createExport(req, res);
};
