import { Request, Response } from 'express';
import mongoose from 'mongoose';
import Template, { type ITemplate } from '../models/Template';
import Brand from '../models/Brand';
import { sanitizeScenes } from '../utils/sceneSchema';
import { logger } from '../utils/logger';
import { canOnDoc } from '../services/workspaceAccess';

/** REST for a user's own scene presets and setup templates (S1b). */

const MAX_TEMPLATES = 60;
const shape = (t: ITemplate) => ({ id: String(t._id), kind: t.kind, name: t.name, scenes: t.scenes, brandId: t.brandId ? String(t.brandId) : null, createdAt: t.createdAt });

export const listTemplates = async (req: Request, res: Response): Promise<void> => {
  const list = await Template.find({ userId: req.user?.userId }).sort({ createdAt: -1 });
  res.json({ success: true, templates: list.map(shape) });
};

export const createTemplate = async (req: Request, res: Response): Promise<void> => {
  try {
    const kind = req.body?.kind === 'setup' ? 'setup' : req.body?.kind === 'scene' ? 'scene' : null;
    if (!kind) { res.status(400).json({ success: false, message: 'Say whether this is a scene or a setup.' }); return; }
    const scenes = sanitizeScenes(req.body?.scenes);
    if (typeof scenes === 'string') { res.status(400).json({ success: false, message: scenes }); return; }
    if (kind === 'scene' && scenes.length !== 1) { res.status(400).json({ success: false, message: 'A scene preset holds one scene.' }); return; }
    if ((await Template.countDocuments({ userId: req.user?.userId })) >= MAX_TEMPLATES) {
      res.status(400).json({ success: false, message: `You can keep up to ${MAX_TEMPLATES} templates. Delete one first.` }); return;
    }
    const name = typeof req.body?.name === 'string' && req.body.name.trim() ? req.body.name.trim().slice(0, 60) : scenes[0].name;
    const bid = req.body?.brandId;
    const brandId = kind === 'setup' && typeof bid === 'string' && mongoose.Types.ObjectId.isValid(bid) && await canOnDoc(String(req.user?.userId), await Brand.findById(bid).select('userId workspaceId').lean(), 'view') ? bid : undefined;
    const t = await Template.create({ userId: req.user?.userId, kind, name, scenes, brandId });
    res.status(201).json({ success: true, template: shape(t) });
  } catch (error) {
    logger.error('createTemplate failed', { error: (error as Error).message });
    res.status(500).json({ success: false, message: 'Could not save the template.' });
  }
};

export const deleteTemplate = async (req: Request, res: Response): Promise<void> => {
  if (!mongoose.Types.ObjectId.isValid(req.params.id)) { res.status(404).json({ success: false, message: 'Template not found.' }); return; }
  const gone = await Template.findOneAndDelete({ _id: req.params.id, userId: req.user?.userId });
  res.status(gone ? 200 : 404).json({ success: Boolean(gone) });
};
