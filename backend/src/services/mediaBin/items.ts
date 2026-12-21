import mongoose from 'mongoose';
import { Edit, Project, Recording } from '../../models/Project';
import { cleanName, isUpload, MAX_ITEM_NAME } from './rules';
import { canInProject, sameWorkspaceShows } from '../workspaceAccess';
import { NOT_TRASHED } from '../../utils/trashRules';

/**
 * The bin's items beyond adding them to an edit: the edits that use one (so an upload in use is never removed
 * from under them), renaming an upload, and the owner's other shows to browse. Scoped to the owner throughout.
 */

type Id = mongoose.Types.ObjectId | string;
const oid = (v: Id) => new mongoose.Types.ObjectId(String(v));
const MAX_SHOWS = 100;
const MAX_EDITS_LISTED = 20;

/**
 * The owner's edits that play this recording: made from it (it is their take), or with it among their added
 * sources (any show, since an edit may use the owner's other shows). Newest first.
 */
export async function editsUsing(userId: Id, recordingId: Id): Promise<Array<{ id: string; name: string }>> {
  const id = String(recordingId);
  // By the shows of the recording's workspace rather than Edit.userId: teammates' edits count too.
  const rec = await Recording.findById(oid(id)).select('projectId').lean<{ projectId: mongoose.Types.ObjectId }>();
  const shows = rec && (await canInProject(String(userId), rec.projectId, 'view')) ? await sameWorkspaceShows(rec.projectId, String(userId)) : [];
  const rows = await Edit.find({ projectId: { $in: shows }, ...NOT_TRASHED, $or: [{ recordingId: oid(id) }, { 'timeline.sources.id': id }] })
    .select('name').sort({ updatedAt: -1 }).limit(MAX_EDITS_LISTED).lean<Array<{ _id: mongoose.Types.ObjectId; name: string }>>();
  return rows.map((r) => ({ id: String(r._id), name: r.name }));
}

interface ItemLean { _id: mongoose.Types.ObjectId; name: string; prep?: unknown; still?: unknown }

/** A take or file of the show, or null. */
export async function showItem(projectId: Id, recordingId: unknown): Promise<ItemLean | null> {
  if (typeof recordingId !== 'string' || !mongoose.Types.ObjectId.isValid(recordingId)) return null;
  return Recording.findOne({ _id: recordingId, projectId: oid(projectId), ...NOT_TRASHED }).select('name prep.state still').lean<ItemLean>();
}

/** Renames an added file of the show (its display name; the stored file keeps its key). Studio takes are renamed from the Library. */
export async function renameUpload(projectId: Id, recordingId: unknown, rawName: unknown): Promise<{ name: string } | { status: number; message: string }> {
  const name = cleanName(rawName, MAX_ITEM_NAME);
  if (!name) return { status: 400, message: 'Give the file a name.' };
  const item = await showItem(projectId, recordingId);
  if (!item) return { status: 404, message: 'That file is not in this show any more.' };
  if (!isUpload(item)) return { status: 409, message: 'Takes recorded in the studio are renamed from the Library.' };
  await Recording.updateOne({ _id: item._id }, { $set: { name } });
  return { name };
}

/** The owner's shows other than `except`, most recently changed first, each with how many takes and files it holds. */
export async function otherShows(userId: Id, except: Id): Promise<Array<{ id: string; name: string; count: number }>> {
  const ids = !(await canInProject(String(userId), except, 'view')) ? [] : (await sameWorkspaceShows(except, String(userId))).filter((s) => String(s) !== String(except));
  const shows = await Project.find({ _id: { $in: ids } }).select('name').sort({ updatedAt: -1 }).limit(MAX_SHOWS)
    .lean<Array<{ _id: mongoose.Types.ObjectId; name: string }>>();
  if (shows.length === 0) return [];
  const counts = await Recording.aggregate<{ _id: mongoose.Types.ObjectId; n: number }>([
    { $match: { projectId: { $in: shows.map((s) => s._id) }, ...NOT_TRASHED } },
    { $group: { _id: '$projectId', n: { $sum: 1 } } },
  ]);
  const byShow = new Map(counts.map((c) => [String(c._id), c.n]));
  return shows.map((s) => ({ id: String(s._id), name: s.name, count: byShow.get(String(s._id)) ?? 0 }));
}

/** The show when it is the owner's, else null (an id of another account reads as missing). */
export async function ownedShow(userId: Id, showId: unknown): Promise<mongoose.Types.ObjectId | null> {
  if (typeof showId !== 'string' || !mongoose.Types.ObjectId.isValid(showId)) return null;
  return (await canInProject(String(userId), showId, 'view')) ? oid(showId) : null;
}
