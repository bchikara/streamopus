import mongoose from 'mongoose';
import { EditVersion } from '../models/EditVersion';
import { docHashOf } from '../utils/docHash';
import { editedDuration, type EditDoc } from '../utils/editSchema';
import { versionsToThin } from '../utils/versionThin';
import { logger } from '../utils/logger';
import { editDiff } from '../utils/editVersionDiff';
import { planOfDoc } from './docVersions';
import { Project, Recording } from '../models/Project';
import type { Plan } from '../config/plans';

/**
 * Kept copies of edits (models/EditVersion.ts). Automatic ones are taken
 * after a stretch of editing, before a big one-shot change and before a
 * restore; each is skipped when the newest version already holds the same
 * document (same docHash), and old automatic ones are thinned
 * (utils/versionThin.ts). Nothing here ever fails a save: errors are logged.
 */

/** A save more than this long after the newest version keeps the saved document as an automatic one. */
export const AUTO_EVERY_MS = 10 * 60_000;
export const MAX_NAMED = 100;

interface EditRef { _id: mongoose.Types.ObjectId; userId?: unknown; recordingId: mongoose.Types.ObjectId }
interface Newest { docHash: string; createdAt: Date }

const newestOf = (editId: mongoose.Types.ObjectId) => EditVersion.findOne({ editId }).sort({ createdAt: -1 }).select('docHash createdAt').lean<Newest | null>();

/** The plan bounding an edit's history (config/plans.ts versionDays, namedVersions): its show's workspace owner's. */
export async function editPlan(edit: EditRef): Promise<Plan> {
  const rec = await Recording.findById(edit.recordingId).select('projectId').lean<{ projectId?: mongoose.Types.ObjectId } | null>();
  const show = rec?.projectId ? await Project.findById(rec.projectId).select('userId workspaceId').lean<{ userId: mongoose.Types.ObjectId; workspaceId?: mongoose.Types.ObjectId } | null>() : null;
  return planOfDoc({ workspaceId: show?.workspaceId ?? null, ownerId: String(show?.userId ?? edit.userId ?? '') });
}

/** Named versions one edit may keep: the plan's, never above MAX_NAMED. */
export const namedLimit = async (edit: EditRef): Promise<number> => Math.min(MAX_NAMED, (await editPlan(edit)).namedVersions);

async function thin(edit: EditRef): Promise<void> {
  const editId = edit._id;
  const rows = await EditVersion.find({ editId, auto: true }).select('_id auto createdAt').lean<Array<{ _id: mongoose.Types.ObjectId; auto: boolean; createdAt: Date }>>();
  const drop = versionsToThin(rows.map((r) => ({ id: String(r._id), auto: r.auto, at: r.createdAt.getTime() })), Date.now(), (await editPlan(edit)).versionDays);
  if (drop.length) await EditVersion.deleteMany({ _id: { $in: drop }, editId, auto: true });
}

/** Keeps `doc` as a version of the edit. An automatic one that would repeat the newest version is not made (the newest is answered instead). */
export async function keepVersion(edit: EditRef, userId: string, doc: EditDoc, name: string, auto: boolean): Promise<{ id: string; made: boolean }> {
  const docHash = docHashOf(doc);
  if (auto) {
    const newest = await EditVersion.findOne({ editId: edit._id }).sort({ createdAt: -1 }).select('_id docHash').lean<{ _id: mongoose.Types.ObjectId; docHash: string } | null>();
    if (newest && newest.docHash === docHash) return { id: String(newest._id), made: false };
  }
  const prev = await EditVersion.findOne({ editId: edit._id }).sort({ createdAt: -1 }).select('doc').lean<{ doc: EditDoc } | null>();
  const summary = editDiff(prev?.doc ?? null, doc);
  const row = await EditVersion.create({ editId: edit._id, userId, recordingId: edit.recordingId, name, auto, doc, docHash, duration: editedDuration(doc), summary });
  if (auto) await thin(edit);
  return { id: String(row._id), made: true };
}

/**
 * After a save that changed the document: the first change an edit ever gets
 * keeps the document as it was before it; after that, a save at least
 * AUTO_EVERY_MS after the newest version keeps the saved document.
 */
export async function versionAfterSave(edit: EditRef, userId: string, before: EditDoc, saved: EditDoc): Promise<void> {
  try {
    const beforeHash = docHashOf(before);
    const savedHash = docHashOf(saved);
    if (beforeHash === savedHash) return;
    const newest = await newestOf(edit._id);
    if (!newest) { await keepVersion(edit, userId, before, '', true); return; }
    if (Date.now() - newest.createdAt.getTime() >= AUTO_EVERY_MS && newest.docHash !== savedHash) await keepVersion(edit, userId, saved, '', true);
  } catch (error) {
    logger.warn('Automatic version not kept', { editId: String(edit._id), error: (error as Error).message });
  }
}

/** Removes the versions of edits matching a filter on EditVersion (editId, recordingId or userId). */
export async function deleteVersions(filter: { editId?: unknown; recordingId?: unknown; userId?: unknown; editIdIn?: unknown[] }): Promise<void> {
  const q: Record<string, unknown> = {};
  if (filter.editId) q.editId = filter.editId;
  if (filter.recordingId) q.recordingId = filter.recordingId;
  if (filter.userId) q.userId = filter.userId;
  if (filter.editIdIn) q.editId = { $in: filter.editIdIn };
  if (Object.keys(q).length === 0) return;
  await EditVersion.deleteMany(q);
}
