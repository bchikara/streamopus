import mongoose from 'mongoose';
import { Edit, Export, Project, Recording } from '../../models/Project';
import { Track } from '../../models/Track';
import { statusOf } from '../export/exportStore';
import type { CommentStream } from '../../models/Comment';
import type { AnchorDoc } from '../../utils/reviewAnchor';
import { NOT_TRASHED } from '../../utils/trashRules';
import { trashedAny } from '../trash/links';
import { NOT_TAKEN_DOWN } from '../../models/takedown';

/**
 * What a comment stream or a review link is about: a take, an edit, or a
 * finished export of an edit; who owns it, its name and length, and (for a
 * link) which stored files play it. Ownership is always the show's owner.
 */

type Id = mongoose.Types.ObjectId;
const validId = (v: unknown): v is string => typeof v === 'string' && mongoose.Types.ObjectId.isValid(v);

export interface Target {
  stream: CommentStream;
  ownerId: string;
  projectId: Id;
  recordingId: Id;
  /** The edit (stream 'edit') or export (stream 'export') the stream belongs to. */
  streamId?: Id;
  editId?: Id;
  exportId?: Id;
  title: string;
  duration: number;
  /** For an edit: its document now; for an export: the document it was rendered from. */
  doc?: AnchorDoc;
  /** An export of part of the edit: EDITED seconds where the file starts. */
  offset?: number;
  /** The app page the owner opens for this stream. */
  ownerLink: string;
}

interface RecLean { _id: Id; projectId: Id; sessionId?: Id; name?: string; duration?: number }

async function ownerOfProject(projectId: Id): Promise<string | null> {
  const p = await Project.findById(projectId).select('userId').lean<{ userId?: Id }>();
  return p?.userId ? String(p.userId) : null;
}

const takePage = (r: RecLean) => `/dashboard/library/${r.sessionId ? String(r.sessionId) : `rec-${r._id}`}?take=${r._id}&review=1`;

export async function takeTarget(recordingId: unknown): Promise<Target | null> {
  if (!validId(recordingId)) return null;
  // A take in the Trash is shown to nobody outside (services/trash/links.ts).
  const r = await Recording.findOne({ _id: recordingId, ...NOT_TRASHED, ...NOT_TAKEN_DOWN }).select('projectId sessionId name duration').lean<RecLean>();
  if (!r) return null;
  const ownerId = await ownerOfProject(r.projectId);
  if (!ownerId) return null;
  const tracks = await Track.find({ recordingId: r._id, status: 'ready' }).select('duration').lean<Array<{ duration?: number }>>();
  const duration = tracks.reduce((m, t) => Math.max(m, Number(t.duration) || 0), 0) || r.duration || 0;
  return { stream: 'take', ownerId, projectId: r.projectId, recordingId: r._id, title: r.name || 'Recording', duration, ownerLink: takePage(r) };
}

interface EditLean { _id: Id; projectId: Id; recordingId: Id; userId?: Id; name: string; timeline?: unknown; duration?: number }

const docOf = (v: unknown): AnchorDoc => {
  const d = (v ?? {}) as { clips?: unknown; sources?: unknown };
  return { clips: Array.isArray(d.clips) ? (d.clips as AnchorDoc['clips']) : [], ...(Array.isArray(d.sources) ? { sources: d.sources as AnchorDoc['sources'] } : {}) };
};

export async function editTarget(editId: unknown): Promise<Target | null> {
  if (!validId(editId)) return null;
  const e = await Edit.findOne({ _id: editId, ...NOT_TRASHED, ...NOT_TAKEN_DOWN }).select('projectId recordingId userId name timeline duration').lean<EditLean>();
  if (!e || await trashedAny(e.recordingId)) return null;
  const ownerId = e.userId ? String(e.userId) : await ownerOfProject(e.projectId);
  if (!ownerId) return null;
  return {
    stream: 'edit', ownerId, projectId: e.projectId, recordingId: e.recordingId, streamId: e._id, editId: e._id,
    title: e.name || 'Edit', duration: e.duration ?? 0, doc: docOf(e.timeline), ownerLink: `/dashboard/edit/${e._id}`,
  };
}

interface ExportLean {
  _id: Id; projectId: Id; recordingId: Id; editId?: Id; userId?: Id; name: string; status: string; kind?: string;
  doc?: unknown; range?: { from: number; to: number }; durationSec?: number; files?: Array<{ key: string; contentType: string }>;
}

/** A finished video or audio export: the comment stream is its edit's (or its own when it has no edit document). */
export async function exportTarget(exportId: unknown): Promise<(Target & { files: ExportLean['files']; exportName: string }) | null> {
  if (!validId(exportId)) return null;
  const x = await Export.findById(exportId).select('projectId recordingId editId userId name status kind doc range durationSec files').lean<ExportLean>();
  if (!x || statusOf(x) !== 'ready' || !(x.kind === undefined || x.kind === 'video' || x.kind === 'audio') || !x.files?.length) return null;
  if (await trashedAny(x.recordingId, x.editId)) return null;
  const ownerId = x.userId ? String(x.userId) : await ownerOfProject(x.projectId);
  if (!ownerId) return null;
  const withEdit = Boolean(x.editId && x.doc);
  return {
    stream: withEdit ? 'edit' : 'export', ownerId, projectId: x.projectId, recordingId: x.recordingId,
    streamId: withEdit ? x.editId : x._id, editId: x.editId, exportId: x._id, title: x.name || 'Export', exportName: x.name,
    duration: x.durationSec ?? 0, ...(withEdit ? { doc: docOf(x.doc), offset: x.range?.from ?? 0 } : {}), files: x.files,
    ownerLink: x.editId ? `/dashboard/edit/${x.editId}` : `/dashboard/library/rec-${x.recordingId}`,
  };
}

/** The stored files a take is watched from: one picture with sound when there is one, else a picture and a separate voice. */
export async function takeMediaKeys(recordingId: Id): Promise<{ video?: string; audio?: string }> {
  type T = { type: string; sourceType?: string; s3Key?: string; hasAudio?: boolean; proxy?: { status?: string; key?: string } };
  const tracks = await Track.find({ recordingId, status: 'ready', isTranslatedTrack: { $ne: true } })
    .select('type sourceType s3Key hasAudio proxy.status proxy.key').sort({ createdAt: 1 }).lean<T[]>();
  const keyOf = (t: T | undefined) => (t ? (t.proxy?.status === 'ready' && t.proxy.key ? t.proxy.key : t.s3Key) : undefined);
  const program = tracks.find((t) => t.sourceType === 'program');
  if (program) return { video: keyOf(program) };
  const videos = tracks.filter((t) => t.type === 'video' && t.sourceType !== 'screen');
  const voiced = videos.find((t) => t.hasAudio === true);
  if (voiced) return { video: keyOf(voiced) };
  const audio = tracks.find((t) => t.type === 'audio' && t.sourceType !== 'music');
  return { ...(videos[0] ? { video: keyOf(videos[0]) } : {}), ...(audio ? { audio: keyOf(audio) } : {}) };
}
