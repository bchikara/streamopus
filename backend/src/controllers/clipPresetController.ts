import { Request, Response } from 'express';
import { ClipPreset, type IClipPreset } from '../models/ClipPreset';
import { presetExtras, sanitizeExtras } from '../utils/clipExtras';
import { logger } from '../utils/logger';

/**
 * Saved clip presets (REST, owner only): the extras one clip has, kept under a
 * name so the next clip gets the same hook length, end card, zoom and music in
 * one press (Opus Clip's and Submagic's saved templates). Scoped by `userId`
 * in every query.
 */

const MAX_PRESETS = 50;
const isId = (v: unknown): v is string => typeof v === 'string' && /^[a-f0-9]{24}$/.test(v);

const view = (p: IClipPreset) => ({ id: String(p._id), name: p.name, extras: p.extras, updatedAt: p.updatedAt });

/** GET /api/clips/presets */
export const listClipPresets = async (req: Request, res: Response): Promise<void> => {
  try {
    const rows = await ClipPreset.find({ userId: req.user!.userId }).sort({ updatedAt: -1 }).limit(MAX_PRESETS);
    res.json({ success: true, presets: rows.map(view) });
  } catch (error) {
    logger.error('GET /api/clips/presets failed', { error: (error as Error).message });
    res.status(500).json({ success: false, message: 'Could not load your presets' });
  }
};

/** POST /api/clips/presets {name, extras}: a preset of that name is replaced. */
export const saveClipPreset = async (req: Request, res: Response): Promise<void> => {
  try {
    const body = req.body as { name?: unknown; extras?: unknown };
    const name = typeof body.name === 'string' ? body.name.replace(/\s+/g, ' ').trim().slice(0, 40) : '';
    if (!name) { res.status(400).json({ success: false, message: 'Give the preset a name.' }); return; }
    const checked = sanitizeExtras(body.extras);
    if (!checked.ok) { res.status(400).json({ success: false, message: checked.message }); return; }
    const userId = req.user!.userId;
    const existing = await ClipPreset.findOne({ userId, name });
    if (!existing && (await ClipPreset.countDocuments({ userId })) >= MAX_PRESETS) {
      res.status(400).json({ success: false, message: `You can keep up to ${MAX_PRESETS} presets. Delete one first.` });
      return;
    }
    const extras = presetExtras(checked.extras);
    const row = existing
      ? await ClipPreset.findOneAndUpdate({ _id: existing._id, userId }, { $set: { extras } }, { new: true })
      : await ClipPreset.create({ userId, name, extras });
    if (!row) { res.status(404).json({ success: false, message: 'Preset not found' }); return; }
    res.json({ success: true, preset: view(row) });
  } catch (error) {
    logger.error('POST /api/clips/presets failed', { error: (error as Error).message });
    res.status(500).json({ success: false, message: 'Could not save the preset' });
  }
};

/** DELETE /api/clips/presets/:presetId */
export const deleteClipPreset = async (req: Request, res: Response): Promise<void> => {
  try {
    if (!isId(req.params.presetId)) { res.status(404).json({ success: false, message: 'Preset not found' }); return; }
    const gone = await ClipPreset.findOneAndDelete({ _id: req.params.presetId, userId: req.user!.userId });
    if (!gone) { res.status(404).json({ success: false, message: 'Preset not found' }); return; }
    res.json({ success: true });
  } catch (error) {
    logger.error('DELETE /api/clips/presets/:id failed', { error: (error as Error).message });
    res.status(500).json({ success: false, message: 'Could not delete the preset' });
  }
};
