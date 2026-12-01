import type { Request, Response } from 'express';
import { logger } from '../utils/logger';
import { agentView } from '../services/connectors/agentState';
import { AgentRefusal, approve, setSkipped } from '../services/connectors/runAction';
import { readable } from './meetingController';

/**
 * The meeting agent's proposals on one meeting (tracker mtg-agent-actions).
 * Every route first checks the caller may read this meeting (readable ->
 * services/meetingReaders.ts meetingReader); a reader sees and runs tasks in
 * their own tools, only the host gets the recap and the follow-up email.
 * Nothing runs without an approve (or the person's own autopilot).
 *
 * GET  /api/meetings/:id/agent         -> {proposals, needs}
 * POST /api/meetings/:id/agent/run     {key, title?} -> {proposal}
 * POST /api/meetings/:id/agent/skip    {key, skip: boolean} -> {proposals, needs}
 */

const caller = (req: Request): string => String(req.user?.userId ?? '');

function fail(res: Response, error: unknown, what: string): void {
  if (error instanceof AgentRefusal) { res.status(error.status).json({ success: false, code: error.code, message: error.message }); return; }
  logger.error(`${what} failed`, { error: (error as Error).message });
  res.status(500).json({ success: false, message: `Could not ${what}. Try again.` });
}

function keyOf(req: Request, res: Response): string | null {
  const key = (req.body as { key?: unknown } | undefined)?.key;
  if (typeof key === 'string' && key.length > 0 && key.length <= 200) return key;
  res.status(400).json({ success: false, message: 'key is required' });
  return null;
}

export const getAgent = async (req: Request, res: Response): Promise<void> => {
  try {
    const found = await readable(req, res);
    if (!found) return;
    res.json({ success: true, ...(await agentView(found.m, caller(req), found.owner)) });
  } catch (error) { fail(res, error, 'load the proposals'); }
};

export const postRun = async (req: Request, res: Response): Promise<void> => {
  try {
    const key = keyOf(req, res);
    if (!key) return;
    const found = await readable(req, res);
    if (!found) return;
    const proposal = await approve(found.m, caller(req), found.owner, key, { title: (req.body as { title?: unknown }).title });
    res.json({ success: true, proposal });
  } catch (error) { fail(res, error, 'run that'); }
};

export const postSkip = async (req: Request, res: Response): Promise<void> => {
  try {
    const key = keyOf(req, res);
    if (!key) return;
    const skip = (req.body as { skip?: unknown }).skip;
    if (typeof skip !== 'boolean') { res.status(400).json({ success: false, message: 'skip must be true or false' }); return; }
    const found = await readable(req, res);
    if (!found) return;
    await setSkipped(found.m, caller(req), found.owner, key, skip);
    res.json({ success: true, ...(await agentView(found.m, caller(req), found.owner)) });
  } catch (error) { fail(res, error, 'change that'); }
};
