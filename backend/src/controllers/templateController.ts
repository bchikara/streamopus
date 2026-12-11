import { Request, Response } from 'express';
import mongoose from 'mongoose';
import Template, { type ITemplate } from '../models/Template';
import Brand from '../models/Brand';
import { sanitizeScenes } from '../utils/sceneSchema';
import { logger } from '../utils/logger';
import { canOnDoc, currentWorkspace } from '../services/workspaceAccess';
import { MAX_SHARED } from '../services/workspaceTemplates';

/** REST for a user's own scene presets and setup templates (S1b). */

const MAX_TEMPLATES = 60;
/** `shared`: offered to the whole workspace (collab-templates); `mine`: the caller made it. */
const shape = (t: ITemplate, me?: string) => ({
  id: String(t._id), kind: t.kind, name: t.name, scenes: t.scenes, brandId: t.brandId ? String(t.brandId) : null, createdAt: t.createdAt,
  shared: Boolean(t.workspaceId), mine: me === undefined || String(t.userId) === me,
});

/** The caller's own templates and the ones shared with the workspace they are in. */
export const listTemplates = async (req: Request, res: Response): Promise<void> => {
  const me = String(req.user?.userId);
  const { ws } = await currentWorkspace(me);
  const list = await Template.find({ $or: [{ userId: req.user?.userId, workspaceId: null }, { workspaceId: ws._id }] }).sort({ createdAt: -1 }).limit(MAX_TEMPLATES + MAX_SHARED);
  res.json({ success: true, templates: list.map((t) => shape(t, me)) });
};

export const createTemplate = async (req: Request, res: Response): Promise<void> => {
  try {
    const kind = req.body?.kind === 'setup' ? 'setup' : req.body?.kind === 'scene' ? 'scene' : null;
    if (!kind) { res.status(400).json({ success: false, message: 'Say whether this is a scene or a setup.' }); return; }
    const scenes = sanitizeScenes(req.body?.scenes);
    if (typeof scenes === 'string') { res.status(400).json({ success: false, message: scenes }); return; }
    if (kind === 'scene' && scenes.length !== 1) { res.status(400).json({ success: false, message: 'A scene preset holds one scene.' }); return; }
    if ((await Template.countDocuments({ userId: req.user?.userId, workspaceId: null })) >= MAX_TEMPLATES) {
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
  // Private rows only: a shared copy is removed through /api/workspace-templates, which re-checks membership and role.
  const gone = await Template.findOneAndDelete({ _id: req.params.id, userId: req.user?.userId, workspaceId: null });
  res.status(gone ? 200 : 404).json({ success: Boolean(gone) });
};
