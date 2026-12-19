import { Request, Response } from 'express';
import mongoose from 'mongoose';
import { Recording } from '../models/Project';
import { generateChaptersForRecording, getChapters, saveChapters } from '../services/chapterService';
import { logger } from '../utils/logger';
import { actionFor, canInProject } from '../services/workspaceAccess';

/**
 * A take's chapters over REST, for the Library (owner only):
 * read them, ask for a fresh draft, save an edited list.
 */

export async function ownedRecording(req: Request) {
  const id = req.params.id;
  if (!mongoose.Types.ObjectId.isValid(id)) return null;
  const recording = await Recording.findById(id).select('projectId tempRecordingId duration')
    .lean<{ _id: mongoose.Types.ObjectId; projectId: mongoose.Types.ObjectId; tempRecordingId?: string; duration?: number }>();
  if (!recording || !(await canInProject(String(req.user?.userId), recording.projectId, actionFor(req)))) return null;
  return recording;
}

/** GET /api/recordings/:id/chapters: the list, or why there is none (status). */
export const getRecordingChapters = async (req: Request, res: Response): Promise<void> => {
  try {
    const recording = await ownedRecording(req);
    if (!recording) { res.status(404).json({ success: false, message: 'Not found' }); return; }
    res.json({ success: true, ...(await getChapters(String(recording._id))) });
  } catch (error) {
    logger.error('getRecordingChapters failed', error as Error);
    res.status(500).json({ success: false, message: 'Could not load the chapters' });
  }
};

/**
 * POST /api/recordings/:id/chapters/generate {replace?}: make Cue's draft again.
 * Refused with 409 when the owner has edited the list, unless `replace` is true.
 */
export const generateRecordingChapters = async (req: Request, res: Response): Promise<void> => {
  try {
    const recording = await ownedRecording(req);
    if (!recording) { res.status(404).json({ success: false, message: 'Not found' }); return; }
    const replace = (req.body as { replace?: unknown } | undefined)?.replace === true;
    const made = await generateChaptersForRecording(String(recording._id), { replaceEdited: replace });
    if (made.ok) { res.json({ success: true, ...made.chapters }); return; }
    if (made.reason === 'edited') { res.status(409).json({ success: false, code: 'edited', message: 'You changed these chapters. Making them again replaces your changes.' }); return; }
    if (made.reason === 'no-transcript') { res.status(409).json({ success: false, code: 'no-transcript', message: 'Make the transcript first. Chapters come from it.' }); return; }
    res.status(404).json({ success: false, message: 'Not found' });
  } catch (error) {
    logger.error('generateRecordingChapters failed', error as Error);
    res.status(500).json({ success: false, message: 'Could not make the chapters' });
  }
};

/** PUT /api/recordings/:id/chapters {chapters:[{id?,start,title}]}: save the edited list (rename, move, add, remove). */
export const saveRecordingChapters = async (req: Request, res: Response): Promise<void> => {
  try {
    const recording = await ownedRecording(req);
    if (!recording) { res.status(404).json({ success: false, message: 'Not found' }); return; }
    const saved = await saveChapters(recording, String(req.user?.userId), (req.body as { chapters?: unknown } | undefined)?.chapters);
    if (!saved.ok) { res.status(400).json({ success: false, message: saved.message }); return; }
    res.json({ success: true, ...saved.chapters });
  } catch (error) {
    logger.error('saveRecordingChapters failed', error as Error);
    res.status(500).json({ success: false, message: 'Could not save the chapters' });
  }
};
