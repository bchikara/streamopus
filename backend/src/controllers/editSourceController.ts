import { NextFunction, Request, Response } from 'express';
import mongoose from 'mongoose';
import multer from 'multer';
import { Edit } from '../models/Project';
import { ownedRecording } from '../services/editSource';
import { binOf, oneSource } from '../services/editSources';
import { MAX_STILL_BYTES, prepareStill } from '../services/media/still';
import { createStillRecording } from '../services/stillRecording';
import { refuseStorage } from '../services/usage';
import { logger } from '../utils/logger';

/**
 * The editor's media bin over REST (owner only): every take and added file of
 * the edit's show, and what one of them plays once it is added to the edit.
 * Anything that is not the caller's answers 404, so ids cannot be probed.
 */

const userIdOf = (req: Request) => String(req.user?.userId);
const notFound = (res: Response) => { res.status(404).json({ success: false, message: 'Not found' }); };

/** The take of the caller's edit, or null. */
async function takeOf(editId: unknown, userId: string) {
  if (typeof editId !== 'string' || !mongoose.Types.ObjectId.isValid(editId) || !mongoose.Types.ObjectId.isValid(userId)) return null;
  const edit = await Edit.findOne({ _id: editId, userId }).select('recordingId').lean<{ recordingId: mongoose.Types.ObjectId }>();
  return edit ? ownedRecording(String(edit.recordingId), userId) : null;
}

/** GET /api/edits/:id/bin: the show's takes and files, newest first, with length, picture and state (preparing / editable / error). */
export const getBin = async (req: Request, res: Response): Promise<void> => {
  try {
    const take = await takeOf(req.params.id, userIdOf(req));
    if (!take) { notFound(res); return; }
    res.json({ success: true, showId: String(take.projectId), items: await binOf(take) });
  } catch (error) {
    logger.error('getBin failed', error as Error);
    res.status(500).json({ success: false, message: 'Could not load the show’s media' });
  }
};

/** GET /api/edits/:id/sources/:recordingId: what a take or file of the same show plays (people and files), to add it to the edit. 409 while it is still being prepared. */
export const getSource = async (req: Request, res: Response): Promise<void> => {
  try {
    const take = await takeOf(req.params.id, userIdOf(req));
    if (!take) { notFound(res); return; }
    const source = await oneSource(take, req.params.recordingId);
    if (!source) {
      // Same show but not ready yet reads differently from "not yours".
      const waiting = typeof req.params.recordingId === 'string' && mongoose.Types.ObjectId.isValid(req.params.recordingId)
        && (await binOf(take)).some((b) => b.id === req.params.recordingId && b.state !== 'editable');
      if (waiting) { res.status(409).json({ success: false, message: 'This file is not ready to edit yet.' }); return; }
      notFound(res);
      return;
    }
    if (!(source.duration > 0)) { res.status(409).json({ success: false, message: 'This recording has nothing to play yet.' }); return; }
    res.json({ success: true, source });
  } catch (error) {
    logger.error('getSource failed', error as Error);
    res.status(500).json({ success: false, message: 'Could not open that recording' });
  }
};

const stillUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_STILL_BYTES, files: 1 } }).single('file');

/** Takes one picture; a file over the cap is refused with a plain reason before anything is read. */
export function imageUpload(req: Request, res: Response, next: NextFunction): void {
  stillUpload(req, res, (error: unknown) => {
    if (error instanceof multer.MulterError && error.code === 'LIMIT_FILE_SIZE') { res.status(413).json({ success: false, message: 'Pictures can be up to 40 MB.' }); return; }
    if (error) { res.status(400).json({ success: false, message: 'Choose one picture.' }); return; }
    next();
  });
}

const nameOf = (v: unknown, fallback: string): string => (typeof v === 'string' && v.trim() ? v.trim() : fallback).replace(/\.[a-z0-9]{2,5}$/i, '').slice(0, 200) || 'Picture';

/**
 * POST /api/edits/:id/images (multipart `file`, optional `name`): a picture (JPG, PNG, WebP, HEIC) added to the
 * edit's show for the editor, read by its content (services/media/still.ts) and counted in storage like any file.
 * Answers with its bin row; it is editable at once.
 */
export const uploadImage = async (req: Request, res: Response): Promise<void> => {
  try {
    const userId = userIdOf(req);
    const take = await takeOf(req.params.id, userId);
    if (!take) { notFound(res); return; }
    const file = req.file;
    if (!file) { res.status(400).json({ success: false, message: 'Choose a picture.' }); return; }
    const refused = await refuseStorage(userId, file.size);
    if (refused) { res.status(402).json({ success: false, message: refused, limit: 'storage' }); return; }
    const made = await prepareStill(file.buffer);
    if (!made.ok) { res.status(made.status).json({ success: false, message: made.message }); return; }
    const recording = await createStillRecording({ userId, projectId: take.projectId, name: nameOf((req.body as { name?: unknown } | undefined)?.name, file.originalname), still: made.still });
    const item = (await binOf(take)).find((b) => b.id === String(recording._id));
    res.status(201).json({ success: true, item });
  } catch (error) {
    logger.error('uploadImage failed', error as Error);
    res.status(500).json({ success: false, message: 'The picture did not upload. Try again.' });
  }
};
