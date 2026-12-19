import { Request, Response } from 'express';
import mongoose from 'mongoose';
import { Recording } from '../models/Project';
import type { IMultitrack } from '../models/Multitrack';
import { tooLarge } from '../services/media/admit';
import { refuseStorage } from '../services/usage';
import { createMultitrack, MultitrackError, multitrackView, readFiles, readNudges } from '../services/multitrack/multitrackImport';
import { enqueueMultitrack } from '../queues/multitrackSyncQueue';
import { logger } from '../utils/logger';
import { actionFor, canInProject } from '../services/workspaceAccess';

/**
 * Files imported together as one take, synced by their sound
 * (services/multitrack/). Owner only, REST.
 */

function handle(fn: (req: Request) => Promise<unknown>) {
  return async (req: Request, res: Response): Promise<void> => {
    try {
      res.json({ success: true, ...(await fn(req) as object) });
    } catch (e) {
      const status = e instanceof MultitrackError ? e.status : 500;
      if (status === 500) logger.error('Multitrack request failed', e as Error);
      res.status(status).json({ success: false, message: status === 500 ? 'That did not work. Try again.' : (e as Error).message, ...(status === 402 ? { limit: 'storage' } : {}) });
    }
  };
}

async function ownedMultitrack(req: Request): Promise<{ _id: mongoose.Types.ObjectId; multitrack: IMultitrack }> {
  const id = req.params.id;
  if (!mongoose.Types.ObjectId.isValid(id)) throw new MultitrackError(404, 'Not found');
  const rec = await Recording.findById(id).select('projectId multitrack').lean<{ _id: mongoose.Types.ObjectId; projectId: mongoose.Types.ObjectId; multitrack?: IMultitrack }>();
  if (!rec?.multitrack || !(await canInProject(String(req.user?.userId), rec.projectId, actionFor(req)))) throw new MultitrackError(404, 'Not found');
  return { _id: rec._id, multitrack: rec.multitrack };
}

/** POST /api/recordings/multitrack {projectId, name, files: [{name, size, person, role}]}: the take, a slot per file. */
export const createMultitrackTake = handle(async (req) => {
  const userId = String(req.user?.userId);
  const { projectId, name } = req.body as { projectId?: unknown; name?: unknown };
  if (typeof projectId !== 'string' || !mongoose.Types.ObjectId.isValid(projectId) || !(await canInProject(userId, projectId, 'edit'))) {
    throw new MultitrackError(403, 'You cannot add files to this show.');
  }
  const files = readFiles(req.body);
  for (const f of files) { const large = tooLarge(f.size); if (large) throw new MultitrackError(413, large); }
  const refused = await refuseStorage(userId, files.reduce((s, f) => s + f.size, 0));
  if (refused) throw new MultitrackError(402, refused);
  const recording = await createMultitrack({ projectId, name: typeof name === 'string' && name.trim() ? name.trim() : files[0].name, files });
  return { recordingId: String(recording._id), slots: files.map((_, slot) => `${recording._id}:${slot}`) };
});

/** GET /api/recordings/:id/multitrack: each file, where it went and how sure. */
export const getMultitrack = handle(async (req) => ({ multitrack: multitrackView((await ownedMultitrack(req)).multitrack) }));

/** POST /api/recordings/:id/multitrack/nudge {nudges: [{slot, nudgeMs}]}: move files by hand; the take is built again. */
export const nudgeMultitrack = handle(async (req) => {
  const { _id, multitrack } = await ownedMultitrack(req);
  const nudges = readNudges(req.body, multitrack.files);
  const set: Record<string, unknown> = { 'multitrack.state': 'syncing', 'multitrack.error': '' };
  for (const [slot, ms] of nudges) set[`multitrack.files.${slot}.nudgeMs`] = ms;
  // Only a built take can be moved, and only one rebuild at a time.
  const claimed = await Recording.updateOne({ _id, 'multitrack.state': 'ready' }, { $set: set });
  if (claimed.modifiedCount === 0) throw new MultitrackError(409, 'This recording is still being put together. Try again in a moment.');
  await enqueueMultitrack({ recordingId: String(_id), mode: 'nudge', rev: multitrack.rev + 1 });
  return { state: 'syncing' };
});
