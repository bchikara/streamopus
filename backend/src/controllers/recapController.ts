import { Request, Response } from 'express';
import { findSessionRole } from '../services/sessionAccess';
import { isRecapId, sessionRecap } from '../services/recap/sessionRecap';
import { logger } from '../utils/logger';

/**
 * GET /api/sessions/:id/recap — the post-show recap (services/recap/). Host
 * and producers only: it names everyone who joined and how their upload is
 * going; guests get their own thank-you screen with only their own upload.
 * Anyone else gets 404, so a session id reveals nothing.
 */
export const getRecap = async (req: Request, res: Response): Promise<void> => {
  try {
    const id = req.params.id;
    const access = isRecapId(id) ? await findSessionRole(id, req.user?.userId) : null;
    if (!access || (access.role !== 'host' && access.role !== 'producer')) {
      res.status(404).json({ success: false, message: 'Session not found' });
      return;
    }
    res.setHeader('Cache-Control', 'no-store');
    res.json({ success: true, role: access.role, recap: await sessionRecap(access.session) });
  } catch (error) {
    logger.error('Recap read failed', error as Error);
    res.status(500).json({ success: false, message: 'Could not load the recap.' });
  }
};
