import { Request, Response } from 'express';
import { logger } from '../utils/logger';
import { findSessionRole } from '../services/sessionAccess';
import { changeRole, crewSeats } from '../services/roleChange';
import { getIOSafe } from '../services/socketService';

/**
 * The host's role menu in the People panel (services/roleChange.ts):
 * GET /api/sessions/:id/roles lists each crew member's seat, whether they have
 * a real Cue account and the producer seats on the host's plan; POST changes
 * one person's seat ({ userId, role: 'producer' | 'guest' }).
 */

export const getRoles = async (req: Request, res: Response): Promise<void> => {
  try {
    const mine = await findSessionRole(req.params.id, req.user?.userId);
    if (!mine || mine.role !== 'host') {
      res.status(404).json({ success: false, message: 'Session not found' });
      return;
    }
    const seats = await crewSeats(mine.session);
    res.status(200).json({ success: true, recording: Boolean(mine.session.recordingActive), ...seats });
  } catch (error) {
    logger.error('Roles list error', error as Error);
    res.status(500).json({ success: false, message: 'Could not load roles' });
  }
};

export const postRole = async (req: Request, res: Response): Promise<void> => {
  try {
    const body = (req.body ?? {}) as { userId?: unknown; role?: unknown };
    const verdict = await changeRole(getIOSafe(), { sessionId: req.params.id, callerId: req.user?.userId, userId: body.userId, to: body.role });
    if (!verdict.ok) {
      res.status(verdict.status).json({ success: false, code: verdict.code, message: verdict.message });
      return;
    }
    res.status(200).json({ success: true, role: body.role });
  } catch (error) {
    logger.error('Role change error', error as Error);
    res.status(500).json({ success: false, message: 'Could not change the role. Try again.' });
  }
};
