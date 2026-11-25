import { Request, Response } from 'express';
import { findSessionRole } from '../services/sessionAccess';
import { runShowAction } from '../services/showControl';
import { canReadShow, canRunShow, normalizeShow, parseShowAction } from '../utils/showState';
import { logger } from '../utils/logger';

/**
 * The Show panel's REST surface: read the live show state, or run one action
 * (fire a lower third or moment, run the countdown, set the goal or ticker,
 * clean feed). Running it is for the host and producers; anyone in the
 * session may read it.
 */

const callerId = (req: Request): string | undefined => (req.user?.userId ? String(req.user.userId) : undefined);

export const getShow = async (req: Request, res: Response): Promise<void> => {
  try {
    const access = await findSessionRole(String(req.params.id), callerId(req));
    if (!access || !canReadShow(access.role)) {
      res.status(404).json({ success: false, message: 'Session not found' });
      return;
    }
    res.json({ success: true, show: normalizeShow(access.session.show), serverNow: Date.now() });
  } catch (error) {
    logger.error('GET /api/sessions/:id/show failed', { error: (error as Error).message });
    res.status(500).json({ success: false, message: 'Could not read the show' });
  }
};

export const postShowAction = async (req: Request, res: Response): Promise<void> => {
  try {
    const access = await findSessionRole(String(req.params.id), callerId(req));
    if (!access) {
      res.status(404).json({ success: false, message: 'Session not found' });
      return;
    }
    if (!canRunShow(access.role)) {
      res.status(403).json({ success: false, message: 'Only the host or a producer can run the show' });
      return;
    }
    const parsed = parseShowAction(req.body);
    if (!parsed.ok) {
      res.status(400).json({ success: false, message: parsed.message });
      return;
    }
    const out = await runShowAction(String(access.session._id), parsed.action);
    if (!out.ok) {
      res.status(out.status).json({ success: false, message: out.message });
      return;
    }
    res.json({ success: true, show: out.show, serverNow: out.serverNow });
  } catch (error) {
    logger.error('POST /api/sessions/:id/show failed', { error: (error as Error).message });
    res.status(500).json({ success: false, message: 'Could not update the show' });
  }
};
