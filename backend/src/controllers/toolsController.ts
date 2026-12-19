import type { Request, Response } from 'express';
import { logger } from '../utils/logger';
import { isToolId } from '../services/tools/toolRules';
import { runTool } from '../services/tools/runTool';
import { uploadsShowFor } from '../services/tools/uploadsShow';
import { autoResultsOn, setAutoResults } from '../services/tools/autoResults';

/**
 * Tools in one step (services/tools/):
 * POST /api/recordings/:id/tools/:tool   run a tool on a recording -> {step, tab, message}
 * POST /api/projects/uploads             the "Uploads" show for dropped files -> {show}
 * GET|PUT /api/prefs/auto-results        automatic transcript and clips {on}
 */

const me = (req: Request): string => String(req.user?.userId);

export const postTool = async (req: Request, res: Response): Promise<void> => {
  try {
    const tool = req.params.tool;
    if (!isToolId(tool)) { res.status(404).json({ success: false, message: 'Unknown tool.' }); return; }
    const answer = await runTool(String(req.params.id), me(req), tool);
    if (!answer.ok) {
      res.status(answer.status).json({ success: false, message: answer.message, ...(answer.code ? { code: answer.code } : {}), ...(answer.status === 402 ? { limit: 'ai' } : {}) });
      return;
    }
    res.json({ success: true, tool, step: answer.step, tab: answer.tab, message: answer.message });
  } catch (error) {
    logger.error('Run tool failed', error as Error);
    res.status(500).json({ success: false, message: 'That did not start. Try again.' });
  }
};

export const postUploadsShow = async (req: Request, res: Response): Promise<void> => {
  try {
    const show = await uploadsShowFor(me(req));
    if (!show) { res.status(403).json({ success: false, message: 'Viewers cannot add files. Ask an admin for Editor access.' }); return; }
    res.json({ success: true, show });
  } catch (error) {
    logger.error('Uploads show failed', error as Error);
    res.status(500).json({ success: false, message: 'Could not get your Uploads show.' });
  }
};

export const getAutoResults = async (req: Request, res: Response): Promise<void> => {
  try {
    res.json({ success: true, on: await autoResultsOn(me(req)) });
  } catch (error) {
    logger.error('Load auto results failed', error as Error);
    res.status(500).json({ success: false, message: 'Something went wrong. Try again.' });
  }
};

export const putAutoResults = async (req: Request, res: Response): Promise<void> => {
  const on = (req.body as { on?: unknown } | undefined)?.on;
  if (typeof on !== 'boolean') { res.status(400).json({ success: false, message: 'on must be true or false' }); return; }
  try {
    res.json({ success: true, on: await setAutoResults(me(req), on) });
  } catch (error) {
    logger.error('Save auto results failed', error as Error);
    res.status(500).json({ success: false, message: 'Something went wrong. Try again.' });
  }
};
