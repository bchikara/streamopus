import { Request, Response } from 'express';
import { Project, Recording } from '../models/Project';
import { binOf } from '../services/editSources';
import { createFolder, deleteFolder, listFolders, moveToFolder, renameFolder, type Refusal } from '../services/mediaBin/folders';
import { editsUsing, otherShows, ownedShow, renameUpload, showItem } from '../services/mediaBin/items';
import { isUpload, usedMessage } from '../services/mediaBin/rules';
import { removeRecording } from '../services/recordingDelete';
import { logger } from '../utils/logger';
import { takeOf } from './editSourceController';
import { actionFor } from '../services/workspaceAccess';

/**
 * The editor's media bin over REST, beyond adding (editSourceController.ts): the show's folders, renaming and
 * removing an added file, and the owner's other shows to add media from. Owner only, reached through the edit:
 * its take's show is the show acted on. Anything not the caller's answers 404, so ids cannot be probed.
 *
 * Folders follow Premiere's bins and Descript's project folders: they only group, so deleting one deletes no
 * media. Removing an upload is refused while an edit plays it (the edits are named), as Premiere warns before
 * removing media used in a sequence, and otherwise goes through the Library's own delete.
 */

const userIdOf = (req: Request) => String(req.user?.userId);
const notFound = (res: Response) => { res.status(404).json({ success: false, message: 'Not found' }); };
const STATUS: Record<Refusal['refused'], number> = { 'not-found': 404, 'too-many': 409, 'bad-name': 400 };
const refuse = (res: Response, r: Refusal) => { res.status(STATUS[r.refused]).json({ success: false, message: r.message }); };
const isRefusal = (v: unknown): v is Refusal => typeof v === 'object' && v !== null && 'refused' in v;

/** Runs a handler for the caller's edit; answers 404 when it is not theirs and 500 (logged) when it throws. */
function withTake(name: string, fail: string, run: (req: Request, res: Response, take: NonNullable<Awaited<ReturnType<typeof takeOf>>>) => Promise<void>) {
  return async (req: Request, res: Response): Promise<void> => {
    try {
      const take = await takeOf(req.params.id, userIdOf(req), actionFor(req));
      if (!take) { notFound(res); return; }
      await run(req, res, take);
    } catch (error) {
      logger.error(`${name} failed`, error as Error);
      res.status(500).json({ success: false, message: fail });
    }
  };
}

/**
 * GET /api/edits/:id/bin[?show=<id>]: a show's takes and files, newest first, with length, picture, state and
 * whether each is an added file. The edit's own show also lists its folders; another of the owner's shows
 * (`show`) is for browsing and adding only.
 */
export const getBin = withTake('getBin', 'Could not load the show’s media', async (req, res, take) => {
  const asked = typeof req.query.show === 'string' && req.query.show !== String(take.projectId) ? await ownedShow(userIdOf(req), req.query.show) : take.projectId;
  if (!asked) { notFound(res); return; }
  const own = String(asked) === String(take.projectId);
  const [items, folders] = await Promise.all([binOf(take, asked), own ? listFolders(userIdOf(req), take.projectId) : Promise.resolve([])]);
  const here = new Set(items.map((i) => i.id));
  res.json({ success: true, showId: String(take.projectId), viewing: String(asked), items, folders: folders.map((f) => ({ ...f, items: f.items.filter((id) => here.has(id)) })) });
});

/** GET /api/edits/:id/bin/shows: the owner's other shows, to add media from. */
export const listBinShows = withTake('listBinShows', 'Could not load your shows', async (req, res, take) => {
  res.json({ success: true, shows: await otherShows(userIdOf(req), take.projectId) });
});

/** POST /api/edits/:id/bin/folders {name?}: a new folder in the show. */
export const createBinFolder = withTake('createBinFolder', 'Could not make the folder', async (req, res, take) => {
  const made = await createFolder(userIdOf(req), take.projectId, (req.body as { name?: unknown } | undefined)?.name);
  if (isRefusal(made)) { refuse(res, made); return; }
  res.status(201).json({ success: true, folder: made });
});

/** PATCH /api/edits/:id/bin/folders/:folderId {name}. */
export const renameBinFolder = withTake('renameBinFolder', 'Could not rename the folder', async (req, res, take) => {
  const done = await renameFolder(userIdOf(req), take.projectId, req.params.folderId, (req.body as { name?: unknown } | undefined)?.name);
  if (isRefusal(done)) { refuse(res, done); return; }
  res.json({ success: true, folder: done });
});

/** DELETE /api/edits/:id/bin/folders/:folderId: the folder goes, what was in it moves back to the show's top level. */
export const deleteBinFolder = withTake('deleteBinFolder', 'Could not delete the folder', async (req, res, take) => {
  const done = await deleteFolder(userIdOf(req), take.projectId, req.params.folderId);
  if (isRefusal(done)) { refuse(res, done); return; }
  res.json({ success: true, moved: done.moved });
});

/** PUT /api/edits/:id/bin/items/:recordingId/folder {folderId|null}: into a folder, or back to the top level. */
export const moveBinItem = withTake('moveBinItem', 'Could not move it', async (req, res, take) => {
  const raw = (req.body as { folderId?: unknown } | undefined)?.folderId;
  const done = await moveToFolder(userIdOf(req), take.projectId, req.params.recordingId, raw === undefined ? null : raw);
  if (isRefusal(done)) { refuse(res, done); return; }
  res.json({ success: true, folderId: done.folderId });
});

/** PATCH /api/edits/:id/bin/items/:recordingId {name}: renames an added file of the show. */
export const renameBinItem = withTake('renameBinItem', 'Could not rename it', async (req, res, take) => {
  const done = await renameUpload(take.projectId, req.params.recordingId, (req.body as { name?: unknown } | undefined)?.name);
  if ('status' in done) { res.status(done.status).json({ success: false, message: done.message }); return; }
  res.json({ success: true, name: done.name });
});

/**
 * DELETE /api/edits/:id/bin/items/:recordingId: removes an added file from the show and deletes its stored file.
 * 409 with `edits` when an edit plays it; 409 for a studio take (deleted from the Library instead).
 */
export const removeBinItem = withTake('removeBinItem', 'Could not remove it', async (req, res, take) => {
  const userId = userIdOf(req);
  const item = await showItem(take.projectId, req.params.recordingId);
  if (!item) { notFound(res); return; }
  if (!isUpload(item)) { res.status(409).json({ success: false, message: 'Takes recorded in the studio are deleted from the Library.' }); return; }
  const using = await editsUsing(userId, item._id);
  if (using.length > 0) { res.status(409).json({ success: false, code: 'in-use', message: usedMessage(item.name, using), edits: using }); return; }
  const [recording, project] = await Promise.all([Recording.findById(item._id), Project.findById(take.projectId)]);
  if (!recording || !project) { notFound(res); return; }
  // The Library's delete: files, edits made from it, exports, and its place in any folder (recordingPurge.ts).
  const purged = await removeRecording(recording, project);
  res.json({ success: true, filesRemoved: purged.files, filesNotRemoved: purged.failed });
});
