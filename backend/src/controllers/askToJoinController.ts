import { Request, Response } from 'express';
import { askStatus, askToJoin, cancelAsk } from '../services/askToJoin';
import { logger } from '../utils/logger';

/**
 * Ask to join from the studio address (services/askToJoin.ts). `:id` is the
 * address as typed (slug or id). Answers carry the caller's own status only,
 * never the session's id, name or anything else about it.
 */

const MESSAGES: Record<string, string> = {
  unavailable: 'You can’t ask to join this session. Ask the host for the join link.',
  'needs-account': 'Sign in with your Cue account to ask to join.',
  denied: 'The host didn’t let you in. You can ask again later.',
  full: 'Lots of people are waiting right now. Try again in a few minutes.',
};

function fail(res: Response, what: string, error: unknown): void {
  logger.error(`Ask to join: ${what} failed`, { error: (error as Error).message });
  res.status(500).json({ success: false, message: 'Something went wrong. Try again.' });
}

export const postAsk = async (req: Request, res: Response): Promise<void> => {
  try {
    const { code, ...body } = await askToJoin(String(req.params.id), String(req.user?.userId));
    const message = MESSAGES[body.status];
    res.status(code).json({ success: code < 300, ...body, ...(message ? { message } : {}) });
  } catch (error) { fail(res, 'ask', error); }
};

export const getAsk = async (req: Request, res: Response): Promise<void> => {
  try {
    res.json({ success: true, ...(await askStatus(String(req.params.id), String(req.user?.userId))) });
  } catch (error) { fail(res, 'status', error); }
};

export const deleteAsk = async (req: Request, res: Response): Promise<void> => {
  try {
    const withdrawn = await cancelAsk(String(req.params.id), String(req.user?.userId));
    res.json({ success: true, withdrawn });
  } catch (error) { fail(res, 'cancel', error); }
};
