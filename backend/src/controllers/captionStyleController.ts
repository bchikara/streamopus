import { Request, Response } from 'express';
import mongoose from 'mongoose';
import CaptionStyle from '../models/CaptionStyle';
import { sanitizeCaptionLook } from '../utils/captionSchema';
import { logger } from '../utils/logger';

/**
 * A person's saved caption looks (/api/caption-styles): list, save, delete.
 * Per user, not per show, like Riverside's caption presets saved per studio
 * owner. The look is cleaned by utils/captionSchema.ts.
 */

export const MAX_CAPTION_STYLES = 20;

const view = (s: { _id: unknown; name: string; look: unknown }) => ({ id: String(s._id), name: s.name, look: sanitizeCaptionLook(s.look) });

export const listCaptionStyles = async (req: Request, res: Response): Promise<void> => {
  try {
    const list = await CaptionStyle.find({ userId: req.user?.userId }).sort({ createdAt: 1 }).lean();
    res.json({ success: true, styles: list.map(view) });
  } catch (error) {
    logger.error('listCaptionStyles failed', error as Error);
    res.status(500).json({ success: false, message: 'Could not load your styles' });
  }
};

/** POST {name, look}: a style with the same name is replaced. */
export const saveCaptionStyle = async (req: Request, res: Response): Promise<void> => {
  try {
    const body = (req.body ?? {}) as { name?: unknown; look?: unknown };
    const name = typeof body.name === 'string' ? body.name.replace(/\s+/g, ' ').trim().slice(0, 40) : '';
    if (!name || !body.look || typeof body.look !== 'object') { res.status(400).json({ success: false, message: 'Give the style a name.' }); return; }
    const userId = req.user?.userId;
    const look = sanitizeCaptionLook(body.look);
    const same = await CaptionStyle.findOne({ userId, name });
    if (same) {
      same.look = look;
      same.markModified('look');
      await same.save();
      res.json({ success: true, style: view(same) });
      return;
    }
    if ((await CaptionStyle.countDocuments({ userId })) >= MAX_CAPTION_STYLES) { res.status(400).json({ success: false, message: `You can keep up to ${MAX_CAPTION_STYLES} styles. Delete one first.` }); return; }
    const made = await CaptionStyle.create({ userId, name, look });
    res.status(201).json({ success: true, style: view(made) });
  } catch (error) {
    logger.error('saveCaptionStyle failed', error as Error);
    res.status(500).json({ success: false, message: 'Could not save the style' });
  }
};

export const deleteCaptionStyle = async (req: Request, res: Response): Promise<void> => {
  try {
    const id = req.params.id;
    const gone = mongoose.Types.ObjectId.isValid(id) ? await CaptionStyle.deleteOne({ _id: id, userId: req.user?.userId }) : null;
    if (!gone?.deletedCount) { res.status(404).json({ success: false, message: 'Not found' }); return; }
    res.json({ success: true });
  } catch (error) {
    logger.error('deleteCaptionStyle failed', error as Error);
    res.status(500).json({ success: false, message: 'Could not delete the style' });
  }
};
