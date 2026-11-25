import mongoose from 'mongoose';
import { MediaFolder } from '../../models/MediaFolder';
import { Recording } from '../../models/Project';
import { cleanName, MAX_FOLDER_NAME, MAX_FOLDERS, nextFolderName } from './rules';

/**
 * The folders of a show's media bin (models/MediaFolder.ts). Every call is scoped to the owner and the show,
 * which the caller has already checked are the edit's (controllers/mediaBinController.ts); a folder or item of
 * another show reads as missing. Checked against a real Mongo by __checks__/media-bin-folders.check.ts.
 */

export interface FolderView { id: string; name: string; items: string[]; createdAt: string }
export type Refusal = { refused: 'not-found' | 'too-many' | 'bad-name'; message: string };
type Id = mongoose.Types.ObjectId | string;

const oid = (v: Id) => new mongoose.Types.ObjectId(String(v));
const valid = (v: unknown): v is string => typeof v === 'string' && mongoose.Types.ObjectId.isValid(v);
const NOT_FOUND: Refusal = { refused: 'not-found', message: 'That folder is gone. Reload the media list.' };

interface FolderLean { _id: mongoose.Types.ObjectId; name: string; recordingIds: mongoose.Types.ObjectId[]; createdAt?: Date }
const viewOf = (f: FolderLean): FolderView => ({ id: String(f._id), name: f.name, items: f.recordingIds.map(String), createdAt: (f.createdAt ?? new Date(0)).toISOString() });

/** The show's folders, oldest first (the order they were made in, as Premiere lists bins). */
export async function listFolders(userId: Id, projectId: Id): Promise<FolderView[]> {
  const rows = await MediaFolder.find({ userId: oid(userId), projectId: oid(projectId) }).sort({ createdAt: 1 }).limit(MAX_FOLDERS).lean<FolderLean[]>();
  return rows.map(viewOf);
}

/** A new empty folder; without a name it is "New folder" (then "New folder 2"…). */
export async function createFolder(userId: Id, projectId: Id, rawName?: unknown): Promise<FolderView | Refusal> {
  const have = await MediaFolder.find({ userId: oid(userId), projectId: oid(projectId) }).select('name').lean<Array<{ name: string }>>();
  if (have.length >= MAX_FOLDERS) return { refused: 'too-many', message: `A show can have up to ${MAX_FOLDERS} folders.` };
  const asked = rawName === undefined || rawName === '' ? null : cleanName(rawName, MAX_FOLDER_NAME);
  if (rawName !== undefined && rawName !== '' && !asked) return { refused: 'bad-name', message: 'Give the folder a name.' };
  const made = await MediaFolder.create({ userId: oid(userId), projectId: oid(projectId), name: asked ?? nextFolderName(have.map((h) => h.name)), recordingIds: [] });
  return viewOf(made.toObject() as unknown as FolderLean);
}

export async function renameFolder(userId: Id, projectId: Id, folderId: unknown, rawName: unknown): Promise<FolderView | Refusal> {
  const name = cleanName(rawName, MAX_FOLDER_NAME);
  if (!name) return { refused: 'bad-name', message: 'Give the folder a name.' };
  if (!valid(folderId)) return NOT_FOUND;
  const row = await MediaFolder.findOneAndUpdate({ _id: folderId, userId: oid(userId), projectId: oid(projectId) }, { $set: { name } }, { new: true }).lean<FolderLean>();
  return row ? viewOf(row) : NOT_FOUND;
}

/** Removes the folder only: what was in it is back at the show's top level, nothing is deleted. */
export async function deleteFolder(userId: Id, projectId: Id, folderId: unknown): Promise<{ moved: number } | Refusal> {
  if (!valid(folderId)) return NOT_FOUND;
  const row = await MediaFolder.findOneAndDelete({ _id: folderId, userId: oid(userId), projectId: oid(projectId) }).lean<FolderLean>();
  return row ? { moved: row.recordingIds.length } : NOT_FOUND;
}

/**
 * Puts a take or file of the show into a folder (`folderId` null: back to the top level). It leaves any other
 * folder of the show first, so it is in one place only.
 */
export async function moveToFolder(userId: Id, projectId: Id, recordingId: unknown, folderId: unknown): Promise<{ folderId: string | null } | Refusal> {
  if (!valid(recordingId) || !(await Recording.exists({ _id: recordingId, projectId: oid(projectId) }))) return { refused: 'not-found', message: 'That file is not in this show any more.' };
  const scope = { userId: oid(userId), projectId: oid(projectId) };
  if (folderId !== null && (!valid(folderId) || !(await MediaFolder.exists({ _id: folderId, ...scope })))) return NOT_FOUND;
  await MediaFolder.updateMany({ ...scope, recordingIds: oid(recordingId) }, { $pull: { recordingIds: oid(recordingId) } });
  if (folderId !== null) await MediaFolder.updateOne({ _id: folderId, ...scope }, { $addToSet: { recordingIds: oid(recordingId) } });
  return { folderId: folderId as string | null };
}
