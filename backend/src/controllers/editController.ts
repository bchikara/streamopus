import { Request, Response, NextFunction } from 'express';
import mongoose from 'mongoose';
import { Edit, Export, Project } from '../models/Project';
import { buildEditSource, ownedRecording, sourceDuration } from '../services/editSource';
import { addedSources, sanitizeForTake } from '../services/editSources';
import { purgeExports } from '../services/export/exportStore';
import { deleteVersions, versionAfterSave } from '../services/editVersions';
import { keepOwnSounds } from '../services/soundLibrary';
import { docHashOf } from '../utils/docHash';
import { Track } from '../models/Track';
import { canvasFor, defaultEditDoc, editedDuration, type EditDoc } from '../utils/editSchema';
import { logger } from '../utils/logger';
import { recordActivity } from '../services/activity';
import { editApprovalStatuses, editHasApproved } from '../services/approvals/gates';
import { LOCKED_MESSAGE } from '../utils/approvalRules';
import { editFor } from '../services/workspaceAccess';
import type { WorkspaceAction } from '../utils/workspaceRoles';
import { purgeReviewOf } from '../services/review/reviewCleanup';

/**
 * The video editor's saved edits over REST (owner only). An edit belongs to
 * one take and never changes it; a take can have several. Anything that is
 * not the caller's answers 404, so ids cannot be probed.
 */

const MAX_EDITS_PER_RECORDING = 50;
const MAX_BODY_BYTES = 1024 * 1024;
const MAX_NAME = 120;
const MAX_SAVE_ID = 64;

interface EditLean {
  _id: mongoose.Types.ObjectId; projectId: mongoose.Types.ObjectId; recordingId: mongoose.Types.ObjectId; userId?: mongoose.Types.ObjectId;
  name: string; timeline: unknown; rev?: number; duration?: number; updatedAt: Date; lastSave?: string;
}

const notFound = (res: Response) => { res.status(404).json({ success: false, message: 'Not found' }); };
const userIdOf = (req: Request) => String(req.user?.userId);
const cleanName = (v: unknown): string => (typeof v === 'string' ? v.trim().slice(0, MAX_NAME) : '');

/** The stored document. `people` is filled in because an empty object may not have been stored. */
const docOf = (e: EditLean): EditDoc => ({ ...(e.timeline as EditDoc), people: (e.timeline as EditDoc).people ?? {} });

function view(e: EditLean) {
  return { id: String(e._id), name: e.name, recordingId: String(e.recordingId), rev: e.rev ?? 1, docHash: docHashOf(docOf(e)), doc: docOf(e), updatedAt: e.updatedAt.toISOString(), ...(e.lastSave ? { lastSave: e.lastSave } : {}) };
}

/** The edit when the caller may do `action` in its show's workspace, or null. The id must be a plain ObjectId string. */
const ownedEdit = (id: unknown, userId: string, action: WorkspaceAction = 'edit'): Promise<EditLean | null> => editFor<EditLean>(id, userId, action);

/** One line of the activity log about an edit (fire and forget; saves fold into one line per working session). */
function logEdit(userId: string, action: 'edit.created' | 'edit.saved' | 'edit.renamed' | 'edit.deleted', e: { id: unknown; name: string; projectId: unknown }, detail?: string): void {
  void recordActivity({ actorId: userId, action, target: { kind: 'edit', id: e.id, name: e.name }, where: { projectId: e.projectId }, ...(detail ? { detail } : {}) });
}

/** Saves are small; refuse a large body before any work is done for it. */
export function editBodyLimit(req: Request, res: Response, next: NextFunction): void {
  const declared = Number(req.headers['content-length'] ?? 0);
  if (declared > MAX_BODY_BYTES || (req.body && Buffer.byteLength(JSON.stringify(req.body)) > MAX_BODY_BYTES)) {
    res.status(413).json({ success: false, message: 'This edit is too large to save.' });
    return;
  }
  next();
}

async function insertEdit(userId: string, recording: { _id: mongoose.Types.ObjectId; projectId: mongoose.Types.ObjectId }, name: string, doc: EditDoc) {
  const edit = await Edit.create({ projectId: recording.projectId, recordingId: recording._id, userId, name, timeline: doc, docHash: docHashOf({ ...doc, people: doc.people ?? {} }), duration: editedDuration(doc), rev: 1 });
  return view(edit.toObject() as EditLean);
}

/** POST /api/edits {recordingId, name?}: a new edit of a take, covering all of it. */
export const createEdit = async (req: Request, res: Response): Promise<void> => {
  try {
    const body = (req.body ?? {}) as { recordingId?: unknown; name?: unknown };
    const recording = await ownedRecording(body.recordingId, userIdOf(req));
    if (!recording) { notFound(res); return; }
    // An added file is editable once the browser can play it (services/media/prepare.ts).
    if (recording.prep && !recording.prep.editable) { res.status(409).json({ success: false, message: recording.prep.state === 'error' ? 'This file could not be prepared for editing.' : 'This file is still being prepared for editing.' }); return; }
    if ((await Edit.countDocuments({ recordingId: recording._id })) >= MAX_EDITS_PER_RECORDING) {
      res.status(409).json({ success: false, message: `A take can have up to ${MAX_EDITS_PER_RECORDING} edits. Delete one to make another.` });
      return;
    }
    const cameras = await Track.find({ recordingId: recording._id, type: 'video', sourceType: { $nin: ['screen', 'program'] }, isTranslatedTrack: { $ne: true } }).select('width height').lean<Array<{ width?: number; height?: number }>>();
    const made = defaultEditDoc(await sourceDuration(recording), canvasFor(cameras));
    if (!made.ok) { res.status(409).json({ success: false, message: made.message }); return; }
    const edit = await insertEdit(userIdOf(req), recording, cleanName(body.name) || `${recording.name} edit`.slice(0, MAX_NAME), made.doc);
    logEdit(userIdOf(req), 'edit.created', { id: edit.id, name: edit.name, projectId: recording.projectId });
    res.status(201).json({ success: true, edit });
  } catch (error) {
    logger.error('createEdit failed', error as Error);
    res.status(500).json({ success: false, message: 'Could not start the edit' });
  }
};

/** How many finished exports each of these edits has, in one query. */
async function readyExportCounts(editIds: mongoose.Types.ObjectId[]): Promise<Map<string, number>> {
  if (editIds.length === 0) return new Map();
  const rows = await Export.aggregate<{ _id: mongoose.Types.ObjectId; n: number }>([
    { $match: { editId: { $in: editIds }, status: { $in: ['ready', 'completed'] } } },
    { $group: { _id: '$editId', n: { $sum: 1 } } },
  ]);
  return new Map(rows.map((r) => [String(r._id), r.n]));
}

/** GET /api/edits?recordingId=<id>: the take's edits, newest change first, each with its rev and how many exports are ready. */
export const listEdits = async (req: Request, res: Response): Promise<void> => {
  try {
    const recording = await ownedRecording(req.query.recordingId, userIdOf(req), 'view');
    if (!recording) { notFound(res); return; }
    const edits = await Edit.find({ recordingId: recording._id })
      .select('name recordingId duration rev updatedAt').sort({ updatedAt: -1 }).limit(MAX_EDITS_PER_RECORDING).lean<EditLean[]>();
    const [ready, approvals] = await Promise.all([readyExportCounts(edits.map((e) => e._id)), editApprovalStatuses(edits.map((e) => e._id))]);
    res.json({ success: true, edits: edits.map((e) => ({
      id: String(e._id), name: e.name, recordingId: String(e.recordingId), duration: e.duration ?? 0, rev: e.rev ?? 1,
      readyExports: ready.get(String(e._id)) ?? 0, updatedAt: e.updatedAt.toISOString(), approval: approvals.get(String(e._id)) ?? 'draft',
    })) });
  } catch (error) {
    logger.error('listEdits failed', error as Error);
    res.status(500).json({ success: false, message: 'Could not load the edits' });
  }
};

/** GET /api/edits/:id: the edit and what it plays (the take's people and files, and each added source's, with its place on the source axis). */
export const getEdit = async (req: Request, res: Response): Promise<void> => {
  try {
    const edit = await ownedEdit(req.params.id, userIdOf(req), 'view');
    const recording = edit && await ownedRecording(String(edit.recordingId), userIdOf(req), 'view');
    if (!edit || !recording) { notFound(res); return; }
    const [source, sources] = await Promise.all([buildEditSource(recording), addedSources(docOf(edit), recording)]);
    res.json({ success: true, edit: view(edit), source, sources });
  } catch (error) {
    logger.error('getEdit failed', error as Error);
    res.status(500).json({ success: false, message: 'Could not open the edit' });
  }
};

/** What a save changes, or the reason it cannot be used. */
async function changesFrom(body: { name?: unknown; doc?: unknown }, edit: EditLean, userId: string): Promise<{ set: Record<string, unknown> } | { status: number; message: string }> {
  const set: Record<string, unknown> = {};
  if (body.name !== undefined) {
    const name = cleanName(body.name);
    if (!name) return { status: 400, message: 'Give the edit a name.' };
    set.name = name;
  }
  if (body.doc !== undefined) {
    const recording = await ownedRecording(String(edit.recordingId), userId);
    if (!recording) return { status: 404, message: 'Not found' };
    const clean = await sanitizeForTake(body.doc, recording);
    if (!clean.ok) return { status: 400, message: clean.message };
    const timeline = await keepOwnSounds(clean.doc, userId, edit.userId ? String(edit.userId) : undefined);
    set.timeline = timeline;
    // The same fingerprint GET and PUT answer with (docOf fills in people), kept so "All my edits" can compare exports without the document.
    set.docHash = docHashOf({ ...timeline, people: timeline.people ?? {} });
    set.duration = editedDuration(clean.doc);
  }
  if (Object.keys(set).length === 0) return { status: 400, message: 'Nothing to save.' };
  return { set };
}

const saveIdOf = (v: unknown): string => (typeof v === 'string' && /^[\w-]{1,64}$/.test(v) ? v.slice(0, MAX_SAVE_ID) : '');

const MAX_AFTER = 8;

/**
 * Which stored edit a save may replace. Normally only the one at `rev`. A
 * save that follows saves whose answers never arrived (the page was closing,
 * the network dropped) names them in `after`: it is also accepted when the
 * stored edit's last save is one of those, which means nobody else has saved
 * in between.
 */
function revFilter(body: { rev?: unknown; force?: unknown; after?: unknown }): Record<string, unknown> {
  if (body.force === true) return {};
  const rev = body.rev as number;
  const after = (Array.isArray(body.after) ? body.after : []).slice(0, MAX_AFTER).map(saveIdOf).filter(Boolean);
  return after.length ? { $or: [{ rev }, { lastSave: { $in: after } }] } : { rev };
}

/**
 * PUT /api/edits/:id {name?, doc?, rev, force?, saveId?, after?}: save. `rev`
 * is the version the editor loaded; when someone else saved since, the answer
 * is 409 with the stored rev, unless `force` is true. The compare and the
 * write are one query. `saveId` names this save (kept as `lastSave`) and
 * `after` lists the caller's earlier saves whose answers were never seen.
 * `docHash` in the answer changes only when the document does.
 */
export const saveEdit = async (req: Request, res: Response): Promise<void> => {
  try {
    const userId = userIdOf(req);
    const body = (req.body ?? {}) as { name?: unknown; doc?: unknown; rev?: unknown; force?: unknown; saveId?: unknown; after?: unknown };
    const force = body.force === true;
    const edit = await ownedEdit(req.params.id, userId);
    if (!edit) { notFound(res); return; }
    if (!force && !(typeof body.rev === 'number' && Number.isInteger(body.rev))) { res.status(400).json({ success: false, message: 'Send the rev you loaded.' }); return; }
    const changes = await changesFrom(body, edit, userId);
    if ('status' in changes) { res.status(changes.status).json({ success: false, message: changes.message }); return; }

    const saved = await Edit.findOneAndUpdate(
      { _id: edit._id, ...revFilter(body) },
      { $set: { ...changes.set, lastSave: saveIdOf(body.saveId) }, $inc: { rev: 1 } },
      { new: true },
    ).lean<EditLean>();
    if (!saved) {
      const now = await Edit.findOne({ _id: edit._id }).select('rev').lean<{ rev?: number }>();
      if (!now) { notFound(res); return; }
      res.status(409).json({ success: false, code: 'conflict', rev: now.rev ?? 1 });
      return;
    }
    if (changes.set.timeline) await versionAfterSave(edit, userId, docOf(edit), docOf(saved));
    if (changes.set.timeline) logEdit(userId, 'edit.saved', { id: edit._id, name: saved.name, projectId: edit.projectId });
    if (changes.set.name && changes.set.name !== edit.name) logEdit(userId, 'edit.renamed', { id: edit._id, name: saved.name, projectId: edit.projectId }, `from ${edit.name}`);
    res.json({ success: true, rev: saved.rev ?? 1, docHash: docHashOf(docOf(saved)), doc: docOf(saved), name: saved.name, updatedAt: saved.updatedAt.toISOString() });
  } catch (error) {
    logger.error('saveEdit failed', error as Error);
    res.status(500).json({ success: false, message: 'Could not save the edit' });
  }
};

/** POST /api/edits/:id/duplicate: a copy of the edit as it is saved now. */
export const duplicateEdit = async (req: Request, res: Response): Promise<void> => {
  try {
    const userId = userIdOf(req);
    const edit = await ownedEdit(req.params.id, userId);
    const recording = edit && await ownedRecording(String(edit.recordingId), userId);
    if (!edit || !recording) { notFound(res); return; }
    if ((await Edit.countDocuments({ recordingId: recording._id })) >= MAX_EDITS_PER_RECORDING) {
      res.status(409).json({ success: false, message: `A take can have up to ${MAX_EDITS_PER_RECORDING} edits. Delete one to make another.` });
      return;
    }
    const clean = await sanitizeForTake(edit.timeline, recording);
    if (!clean.ok) { res.status(409).json({ success: false, message: clean.message }); return; }
    const copy = await insertEdit(userId, recording, `${edit.name.slice(0, MAX_NAME - 5)} copy`, clean.doc);
    logEdit(userId, 'edit.created', { id: copy.id, name: copy.name, projectId: edit.projectId }, `copy of ${edit.name}`);
    res.status(201).json({ success: true, edit: copy });
  } catch (error) {
    logger.error('duplicateEdit failed', error as Error);
    res.status(500).json({ success: false, message: 'Could not copy the edit' });
  }
};

/** DELETE /api/edits/:id */
export const deleteEdit = async (req: Request, res: Response): Promise<void> => {
  try {
    const edit = await ownedEdit(req.params.id, userIdOf(req));
    if (!edit) { res.status(404).json({ success: false, message: 'Edit not found' }); return; }
    if (await editHasApproved(edit._id)) { res.status(409).json({ success: false, code: 'approved', message: `An export of this edit is approved. ${LOCKED_MESSAGE}` }); return; }
    // Its exports go with it: the ones rendering are stopped and the stored files are removed.
    await purgeExports({ editId: edit._id });
    await deleteVersions({ editId: edit._id });
    await purgeReviewOf({ editId: edit._id });
    await Edit.deleteOne({ _id: edit._id });
    await Project.updateMany({ edits: edit._id }, { $pull: { edits: edit._id } });
    logEdit(userIdOf(req), 'edit.deleted', { id: edit._id, name: edit.name, projectId: edit.projectId });
    res.status(200).json({ success: true, message: 'Edit deleted successfully' });
  } catch (error) {
    logger.error('deleteEdit error', error as Error);
    res.status(500).json({ success: false, message: 'Failed to delete edit' });
  }
};
