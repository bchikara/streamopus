import { Request, Response } from 'express';
import { askStatus, askToJoin, cancelAsk } from '../services/askToJoin';
import { logger } from '../utils/logger';

/**
 * Ask to join from the studio address (services/askToJoin.ts). `:id` is the
 * address as typed (slug or id). Answers carry the caller's own status only,
 * never the session's id, name, recording state or anything else about it, and
 * every answer is held to the same minimum time, so whether the address is a
 * real, open session cannot be read from the answer or how long it took
 * (security review 2026-12-20).
 */

/** Every answer takes at least this long (a real knock's own work fits well inside it). */
export const ASK_ANSWER_FLOOR_MS = 300;
export const ASK_READ_FLOOR_MS = 150;

const MESSAGES: Record<string, string> = {
  'needs-account': 'Sign in with your Cue account to ask to join.',
  denied: 'The host didn’t let you in. You can ask again later.',
  'slow-down': 'You have asked at a lot of studios today. Try again tomorrow, or ask the host for the join link.',
};

async function heldTo(started: number, floorMs: number): Promise<void> {
  const left = started + floorMs - Date.now();
  if (left > 0) await new Promise((r) => setTimeout(r, left));
}

function fail(res: Response, what: string, error: unknown): void {
  logger.error(`Ask to join: ${what} failed`, { error: (error as Error).message });
  res.status(500).json({ success: false, message: 'Something went wrong. Try again.' });
}

export const postAsk = async (req: Request, res: Response): Promise<void> => {
  const started = Date.now();
  try {
    const { code, status } = await askToJoin(String(req.params.id), String(req.user?.userId));
    await heldTo(started, ASK_ANSWER_FLOOR_MS);
    const message = MESSAGES[status];
    res.status(code).json({ success: code < 300, status, ...(message ? { message } : {}) });
  } catch (error) { fail(res, 'ask', error); }
};

export const getAsk = async (req: Request, res: Response): Promise<void> => {
  const started = Date.now();
  try {
    const { status } = await askStatus(String(req.params.id), String(req.user?.userId));
    await heldTo(started, ASK_READ_FLOOR_MS);
    res.json({ success: true, status });
  } catch (error) { fail(res, 'status', error); }
};

/** Always the same answer: whether there was a real knock to withdraw is not said. */
export const deleteAsk = async (req: Request, res: Response): Promise<void> => {
  const started = Date.now();
  try {
    await cancelAsk(String(req.params.id), String(req.user?.userId));
    await heldTo(started, ASK_READ_FLOOR_MS);
    res.json({ success: true, status: 'none' });
  } catch (error) { fail(res, 'cancel', error); }
};
