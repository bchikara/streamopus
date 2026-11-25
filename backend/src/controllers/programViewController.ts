import { Request, Response } from 'express';
import { findSessionRole } from '../services/sessionAccess';
import { StreamRun } from '../models/Usage';
import { programOnAir } from '../utils/programOnAir';
import { logger } from '../utils/logger';

/**
 * GET /api/sessions/:id/program: is a composed program on air (stream or
 * finished-show recording)? Anyone on the session may ask; guests use it to
 * offer "What viewers see". Deliberately minimal: the picture itself (the
 * on-air scene, brand, show and seats) reaches every participant through the
 * LiveKit room metadata the stream renderer draws from, so this answers only
 * on/off and the server clock (for the show countdown).
 */
export const getProgram = async (req: Request, res: Response): Promise<void> => {
  try {
    const access = await findSessionRole(String(req.params.id), req.user?.userId ? String(req.user.userId) : undefined);
    if (!access) {
      res.status(404).json({ success: false, message: 'Session not found' });
      return;
    }
    const s = access.session;
    const streamOpen = Boolean(await StreamRun.exists({ sessionId: s._id, endedAt: { $exists: false } }));
    const onAir = programOnAir({ streamOpen, recordingActive: s.recordingActive, recordProgram: s.recordProgram, audioOnly: s.audioOnly });
    res.json({ success: true, onAir, streaming: streamOpen, serverNow: Date.now() });
  } catch (error) {
    logger.error('GET /api/sessions/:id/program failed', { error: (error as Error).message });
    res.status(500).json({ success: false, message: 'Could not read the program' });
  }
};
