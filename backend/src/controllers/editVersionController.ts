import { Request, Response } from 'express';
import mongoose from 'mongoose';
import { EditVersion } from '../models/EditVersion';
import { ownedRecording } from '../services/editSource';
import { sanitizeForTake, sourceIdsOf } from '../services/editSources';
import { keepVersion, namedLimit } from '../services/editVersions';
import { keepOwnSounds } from '../services/soundLibrary';
import { docHashOf } from '../utils/docHash';
import { type EditDoc } from '../utils/editSchema';
import { logger } from '../utils/logger';
import { actionFor, editFor } from '../services/workspaceAccess';
import type { WorkspaceAction } from '../utils/workspaceRoles';

/**
 * Versions of an edit over REST, owner only (services/editVersions.ts).
 * Restoring keeps the current state as an automatic version first and
 * answers with the chosen version's document; the editor puts it on screen
 * as one undo step and saves it as a new revision, so a restore never
 * destroys anything and can itself be undone.
 */

interface EditLean { _id: mongoose.Types.ObjectId; userId: mongoose.Types.ObjectId; recordingId: mongoose.Types.ObjectId; timeline: unknown; name: string }
interface VersionLean { _id: mongoose.Types.ObjectId; name: string; auto: boolean; doc: unknown; docHash: string; duration: number; createdAt: Date; summary?: string[] }

const MAX_NAME = 120;
const userIdOf = (req: Request) => String(req.user?.userId);
const notFound = (res: Response) => { res.status(404).json({ success: false, message: 'Not found' }); };
const oid = (v: unknown): v is string => typeof v === 'string' && /^[0-9a-f]{24}$/i.test(v);
const cleanName = (v: unknown): string => (typeof v === 'string' ? v.trim().slice(0, MAX_NAME) : '');

/** The edit when the caller may do `action` in its show's workspace (services/workspaceAccess.ts). */
const ownedEdit = (id: unknown, userId: string, action: WorkspaceAction): Promise<EditLean | null> => (oid(id) ? editFor<EditLean>(id, userId, action, 'userId recordingId timeline name') : Promise.resolve(null));
const ownedVersion = (edit: EditLean, vid: unknown) => (oid(vid) ? EditVersion.findOne({ _id: vid, editId: edit._id }).lean<VersionLean>() : Promise.resolve(null));
const docOf = (v: unknown): EditDoc => ({ ...(v as EditDoc), people: (v as EditDoc).people ?? {} });
const summary = (v: VersionLean, currentHash: string) => ({
  id: String(v._id), name: v.name, auto: v.auto, duration: v.duration, docHash: v.docHash, createdAt: v.createdAt.toISOString(), current: v.docHash === currentHash, summary: v.summary ?? [],
});

/** A document cleaned against the take as it is now, with only the caller's own sounds. */
async function cleaned(edit: EditLean, raw: unknown, userId: string, stored = true): Promise<EditDoc | null> {
  const recording = await ownedRecording(String(edit.recordingId), userId);
  if (!recording) return null;
  // A version was checked when it was saved; the current edit's sources too (a guest keeps what members added).
  const clean = await sanitizeForTake(raw, recording, { userId, keep: [...sourceIdsOf(edit.timeline), ...(stored ? sourceIdsOf(raw) : [])] });
  return clean.ok ? keepOwnSounds(clean.doc, userId, edit.userId ? String(edit.userId) : undefined) : null;
}

function fail(res: Response, what: string, error: unknown): void {
  logger.error(`${what} failed`, error as Error);
  res.status(500).json({ success: false, message: 'Something went wrong with the versions. Try again.' });
}

/** GET /api/edits/:id/versions: newest first, without their documents. `current`: same document as the edit now. */
export const listVersions = async (req: Request, res: Response): Promise<void> => {
  try {
    const edit = await ownedEdit(req.params.id, userIdOf(req), actionFor(req));
    if (!edit) { notFound(res); return; }
    const rows = await EditVersion.find({ editId: edit._id }).select('-doc').sort({ createdAt: -1 }).limit(300).lean<VersionLean[]>();
    const hash = docHashOf(docOf(edit.timeline));
    res.json({ success: true, versions: rows.map((v) => summary(v, hash)) });
  } catch (error) { fail(res, 'listVersions', error); }
};

/** GET /api/edits/:id/versions/:vid: one version with its document (for the preview of what differs). */
export const getVersion = async (req: Request, res: Response): Promise<void> => {
  try {
    const edit = await ownedEdit(req.params.id, userIdOf(req), actionFor(req));
    const v = edit && await ownedVersion(edit, req.params.vid);
    if (!edit || !v) { notFound(res); return; }
    res.json({ success: true, version: { ...summary(v, docHashOf(docOf(edit.timeline))), doc: docOf(v.doc) } });
  } catch (error) { fail(res, 'getVersion', error); }
};

/**
 * POST /api/edits/:id/versions {name} keeps the edit as saved now as a named
 * version. {auto: true, name?, doc} keeps the given document as an automatic
 * one (the editor sends what was on screen just before a big one-shot change).
 */
export const createVersion = async (req: Request, res: Response): Promise<void> => {
  try {
    const userId = userIdOf(req);
    const body = (req.body ?? {}) as { name?: unknown; auto?: unknown; doc?: unknown };
    const edit = await ownedEdit(req.params.id, userId, actionFor(req));
    if (!edit) { notFound(res); return; }
    const auto = body.auto === true;
    const name = cleanName(body.name);
    if (!auto && !name) { res.status(400).json({ success: false, message: 'Give the version a name.' }); return; }
    const limit = auto ? 0 : await namedLimit(edit);
    if (!auto && (await EditVersion.countDocuments({ editId: edit._id, auto: false })) >= limit) {
      res.status(409).json({ success: false, code: 'named-limit', message: `Your plan keeps up to ${limit} named versions of an edit. Delete one first.` });
      return;
    }
    // A document sent by the browser is never trusted for kept sources; only stored ones are.
    const doc = await cleaned(edit, auto ? body.doc : edit.timeline, userId, !auto);
    if (!doc) { res.status(400).json({ success: false, message: 'That version could not be kept.' }); return; }
    const kept = await keepVersion(edit, userId, doc, name, auto);
    res.status(kept.made ? 201 : 200).json({ success: true, id: kept.id, made: kept.made });
  } catch (error) { fail(res, 'createVersion', error); }
};

/** PATCH /api/edits/:id/versions/:vid {name}: renaming an automatic version makes it a named one (kept for good). */
export const renameVersion = async (req: Request, res: Response): Promise<void> => {
  try {
    const name = cleanName((req.body as { name?: unknown } | undefined)?.name);
    if (!name) { res.status(400).json({ success: false, message: 'Give the version a name.' }); return; }
    const edit = await ownedEdit(req.params.id, userIdOf(req), actionFor(req));
    if (!edit || !oid(req.params.vid)) { notFound(res); return; }
    const v = await EditVersion.findOneAndUpdate({ _id: req.params.vid, editId: edit._id }, { $set: { name, auto: false } }, { new: true }).select('-doc').lean<VersionLean>();
    if (!v) { notFound(res); return; }
    res.json({ success: true, version: summary(v, docHashOf(docOf(edit.timeline))) });
  } catch (error) { fail(res, 'renameVersion', error); }
};

/** DELETE /api/edits/:id/versions/:vid */
export const deleteVersion = async (req: Request, res: Response): Promise<void> => {
  try {
    const edit = await ownedEdit(req.params.id, userIdOf(req), actionFor(req));
    if (!edit || !oid(req.params.vid)) { notFound(res); return; }
    const gone = await EditVersion.deleteOne({ _id: req.params.vid, editId: edit._id });
    if (gone.deletedCount === 0) { notFound(res); return; }
    res.json({ success: true });
  } catch (error) { fail(res, 'deleteVersion', error); }
};

/**
 * POST /api/edits/:id/versions/:vid/restore: keeps the edit as saved now as
 * an automatic version ("Before restoring …"), then answers with the chosen
 * version's document cleaned against the take as it is now.
 */
export const restoreVersion = async (req: Request, res: Response): Promise<void> => {
  try {
    const userId = userIdOf(req);
    const edit = await ownedEdit(req.params.id, userId, actionFor(req));
    const v = edit && await ownedVersion(edit, req.params.vid);
    if (!edit || !v) { notFound(res); return; }
    const doc = await cleaned(edit, v.doc, userId);
    const now = await cleaned(edit, edit.timeline, userId);
    if (!doc || !now) { res.status(409).json({ success: false, message: 'This version no longer fits the take.' }); return; }
    const label = v.name ? `Before restoring “${v.name}”` : 'Before restoring an earlier version';
    const kept = await keepVersion(edit, userId, now, label.slice(0, MAX_NAME), true);
    // Restoring adds the chosen state as a new version on top; nothing after it is lost (collab-versions).
    const restored = await keepVersion(edit, userId, doc, (v.name ? `Restored “${v.name}”` : 'Restored an earlier version').slice(0, MAX_NAME), true);
    res.json({ success: true, doc, keptId: kept.id, restoredId: restored.id, name: v.name });
  } catch (error) { fail(res, 'restoreVersion', error); }
};
