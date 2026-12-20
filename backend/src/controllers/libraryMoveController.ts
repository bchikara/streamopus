import { Request, Response } from 'express';
import mongoose from 'mongoose';
import { Project, Recording } from '../models/Project';
import Session from '../models/Session';
import { logger } from '../utils/logger';
import { memberProjectAccess } from '../services/workspaceAccess';

/**
 * POST /api/library/:key/move {showId}: move a Library item (one take,
 * "rec-<id>", or a session with all its takes) into another of your shows.
 * The takes, both shows' lists and the session's own show link move
 * together, so new takes in that session land in the new show too. Replaces
 * the old show page's GraphQL moveRecording.
 */
export const moveLibraryItem = async (req: Request, res: Response): Promise<void> => {
  try {
    const userId = String(req.user?.userId);
    const key = req.params.key;
    const showId = (req.body as { showId?: unknown })?.showId;
    const recId = key.startsWith('rec-') ? key.slice(4) : null;
    const id = recId ?? key;
    if (typeof showId !== 'string' || !mongoose.Types.ObjectId.isValid(showId) || !mongoose.Types.ObjectId.isValid(id)) {
      res.status(400).json({ success: false, message: 'Pick a show' });
      return;
    }
    // Guests never move takes in or out of a show (memberProjectAccess).
    const access = await memberProjectAccess(userId, showId, 'edit');
    if (!access.ok) { res.status(access.status).json({ success: false, message: access.message }); return; }
    const target = access.project;

    // Only takes in shows the caller may change move.
    const found = await Recording.find(recId ? { _id: recId } : { sessionId: id }).select('_id projectId').lean<{ _id: mongoose.Types.ObjectId; projectId: mongoose.Types.ObjectId }[]>();
    const editable = new Set<string>();
    for (const pid of new Set(found.map((r) => String(r.projectId)))) if ((await memberProjectAccess(userId, pid, 'edit')).ok) editable.add(pid);
    const recs = found.filter((r) => editable.has(String(r.projectId)));
    if (recs.length === 0) { res.status(404).json({ success: false, message: 'Not found in your library' }); return; }

    const ids = recs.map((r) => r._id);
    const from = Array.from(new Set(recs.map((r) => String(r.projectId)))).filter((p) => p !== showId);
    await Promise.all([
      Recording.updateMany({ _id: { $in: ids } }, { $set: { projectId: target._id } }),
      Project.updateMany({ _id: { $in: from } }, { $pull: { recordings: { $in: ids } } }),
      Project.updateOne({ _id: target._id }, { $addToSet: { recordings: { $each: ids } } }),
      recId ? null : Session.updateOne({ _id: id, projectId: { $in: [...editable].map((p) => new mongoose.Types.ObjectId(p)) } }, { $set: { projectId: target._id } }),
    ]);
    res.json({ success: true, show: { id: String(target._id), name: target.name }, moved: ids.length });
  } catch (error) {
    logger.error('moveLibraryItem failed', error as Error);
    res.status(500).json({ success: false, message: 'Could not move it' });
  }
};
