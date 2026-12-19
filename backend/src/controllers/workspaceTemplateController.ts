import { Request, Response } from 'express';
import { logger } from '../utils/logger';
import { libraryOf, removeShared, shareTemplate } from '../services/workspaceTemplates';

/**
 * /api/workspace-templates: the templates shared with the caller's current
 * workspace (services/workspaceTemplates.ts). GET the library, POST {kind, id}
 * to share one of your own, DELETE /:kind/:id to remove a shared one (who
 * shared it, or an owner/admin). Using one goes through the existing routes
 * (a new setup from its scenes; edit looks appear in the editor's Templates).
 */

const me = (req: Request): string => String(req.user?.userId);

export const getLibrary = async (req: Request, res: Response): Promise<void> => {
  try {
    res.json({ success: true, ...(await libraryOf(me(req))) });
  } catch (error) {
    logger.error('getLibrary failed', { error: (error as Error).message });
    res.status(500).json({ success: false, message: 'Could not load the templates.' });
  }
};

export const postShare = async (req: Request, res: Response): Promise<void> => {
  try {
    const body = (req.body ?? {}) as { kind?: unknown; id?: unknown };
    const r = await shareTemplate(me(req), body.kind, body.id);
    if (!r.ok) { res.status(r.status).json({ success: false, message: r.message }); return; }
    res.status(201).json({ success: true, template: r.template });
  } catch (error) {
    logger.error('postShare failed', { error: (error as Error).message });
    res.status(500).json({ success: false, message: 'Could not share the template.' });
  }
};

export const deleteShared = async (req: Request, res: Response): Promise<void> => {
  try {
    const r = await removeShared(me(req), req.params.kind, req.params.id);
    if (!r.ok) { res.status(r.status).json({ success: false, message: r.message }); return; }
    res.json({ success: true });
  } catch (error) {
    logger.error('deleteShared failed', { error: (error as Error).message });
    res.status(500).json({ success: false, message: 'Could not remove the template.' });
  }
};
