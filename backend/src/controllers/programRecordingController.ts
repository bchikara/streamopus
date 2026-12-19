import { Request, Response } from 'express';
import Session from '../models/Session';
import { findSessionRole } from '../services/sessionAccess';
import { logger } from '../utils/logger';

/**
 * The "Also save the finished show" switch (services/programRecording.ts).
 * Saved on the session so it stays the same for every take of that show;
 * the host and producers can change it, everyone on the session can read it.
 */

export const getRecordProgram = async (req: Request, res: Response): Promise<void> => {
  try {
    const access = await findSessionRole(String(req.params.id), req.user?.userId ? String(req.user.userId) : undefined);
    if (!access) {
      res.status(404).json({ success: false, message: 'Session not found' });
      return;
    }
    res.json({ success: true, recordProgram: Boolean(access.session.recordProgram) });
  } catch (error) {
    logger.error('GET /api/sessions/:id/record-program failed', { error: (error as Error).message });
    res.status(500).json({ success: false, message: 'Could not read the setting' });
  }
};

export const putRecordProgram = async (req: Request, res: Response): Promise<void> => {
  try {
    const on = (req.body as { recordProgram?: unknown })?.recordProgram;
    if (typeof on !== 'boolean') {
      res.status(400).json({ success: false, message: 'recordProgram must be true or false' });
      return;
    }
    const access = await findSessionRole(String(req.params.id), req.user?.userId ? String(req.user.userId) : undefined);
    if (access?.role !== 'host' && access?.role !== 'producer') {
      res.status(403).json({ success: false, message: 'Only the host or a producer can change this' });
      return;
    }
    await Session.updateOne({ _id: access.session._id }, { $set: { recordProgram: on } });
    res.json({ success: true, recordProgram: on });
  } catch (error) {
    logger.error('PUT /api/sessions/:id/record-program failed', { error: (error as Error).message });
    res.status(500).json({ success: false, message: 'Could not save the setting' });
  }
};
