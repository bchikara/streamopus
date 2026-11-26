import { Request, Response } from 'express';
import { findSessionRole } from '../services/sessionAccess';
import { interactForExport } from '../services/interactStore';
import { canModerate } from '../utils/questions';
import { pollsCsv, questionsCsv } from '../utils/interactCsv';
import { logger } from '../utils/logger';

/**
 * GET /api/sessions/:id/interact/export?what=questions|polls: the session's
 * questions or poll results as CSV, for the host and producers (Slido's and
 * Zoom's post-webinar reports). Reads the live copy when the show is still on,
 * else the one saved at the end.
 */
export const exportInteract = async (req: Request, res: Response): Promise<void> => {
  try {
    const userId = req.user?.userId ? String(req.user.userId) : undefined;
    const access = await findSessionRole(String(req.params.id), userId);
    if (!access) {
      res.status(404).json({ success: false, message: 'Session not found' });
      return;
    }
    if (!canModerate(access.role)) {
      res.status(403).json({ success: false, message: 'Only the host or a producer can export questions and polls' });
      return;
    }
    const what = req.query.what === 'polls' ? 'polls' : 'questions';
    const state = await interactForExport(String(access.session._id));
    const csv = what === 'polls' ? pollsCsv(state.polls, state.names) : questionsCsv(state.questions, state.pinned);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="cue-${what}-${String(access.session._id)}.csv"`);
    res.setHeader('Cache-Control', 'private, no-store');
    res.send(csv);
  } catch (error) {
    logger.error('GET /api/sessions/:id/interact/export failed', { error: (error as Error).message });
    res.status(500).json({ success: false, message: 'Could not export' });
  }
};
