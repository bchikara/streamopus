import { Request, Response } from 'express';
import { listAiActivity } from '../services/aiActivity/list';
import { undoAiAction } from '../services/aiActivity/undo';
import { logger } from '../utils/logger';

/**
 * Settings > AI activity (services/aiActivity/).
 * GET  /api/ai-activity?kind=clips|posts|replies&before=<ISO>  any member of the current workspace
 * POST /api/ai-activity/undo {action: reject|unschedule|delete|dismiss, target}  editors and up (checked per action)
 */

const userOf = (req: Request): string => String(req.user?.userId);

export const getAiActivity = async (req: Request, res: Response): Promise<void> => {
  try {
    res.json({ success: true, ...(await listAiActivity(userOf(req), { kind: req.query.kind, before: req.query.before })) });
  } catch (error) {
    logger.error('GET /api/ai-activity failed', { error: (error as Error).message });
    res.status(500).json({ success: false, message: 'Could not load the AI activity.' });
  }
};

export const postAiUndo = async (req: Request, res: Response): Promise<void> => {
  try {
    const out = await undoAiAction(userOf(req), req.body);
    if (out.ok) { res.json({ success: true, message: out.message }); return; }
    res.status(out.status).json({ success: false, ...(out.code ? { code: out.code } : {}), message: out.message });
  } catch (error) {
    logger.error('POST /api/ai-activity/undo failed', { error: (error as Error).message });
    res.status(500).json({ success: false, message: 'Could not undo it. Try again.' });
  }
};
