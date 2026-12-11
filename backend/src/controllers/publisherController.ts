import type { Request, Response } from 'express';
import { auditInCurrent } from '../services/audit/auditLog';
import { logger } from '../utils/logger';
import { currentWorkspace } from '../services/workspaceAccess';
import { approveDraft, editDraft, listDrafts, rejectDraft } from '../services/publisher/drafts';
import { listLog } from '../services/publisher/log';
import { runNow } from '../services/publisher/manualRun';
import { setPaused } from '../services/publisher/pause';
import { publisherView, PublisherError, saveAccount, saveSettings } from '../services/publisher/settings';

/**
 * The Publisher worker over REST (services/publisher/). Every route is
 * behind sign-in and checks the caller's role in the current workspace (or
 * the draft's): members read, editors and up change.
 */

const userIdOf = (req: Request): string => String(req.user?.userId);

function fail(res: Response, error: unknown, what: string): void {
  if (error instanceof PublisherError) { res.status(error.status).json({ success: false, code: error.code || undefined, message: error.message }); return; }
  const status = (error as { status?: unknown }).status;
  if (typeof status === 'number' && status >= 400 && status < 500) { res.status(status).json({ success: false, message: (error as Error).message }); return; }
  logger.error(`Publisher: ${what} failed`, error as Error);
  res.status(500).json({ success: false, message: `Could not ${what}. Try again.` });
}

/** The audit line for an account's Publisher mode: autopilot on is its own line (adv-audit-logs). */
function auditPublisherMode(userId: string, accountId: string, body: unknown): void {
  const mode = (body as { mode?: unknown } | null)?.mode;
  if (typeof mode !== 'string') return;
  const target = { kind: 'publishing' as const, id: accountId, name: 'Publisher on an account' };
  if (mode === 'auto') auditInCurrent(userId, 'autopilot.on', target, 'Publisher autopilot');
  else auditInCurrent(userId, 'publishing.settings', target, `Publisher mode: ${mode.slice(0, 20)}`);
}

export const getPublisher = async (req: Request, res: Response): Promise<void> => {
  try { res.json({ success: true, publisher: await publisherView(userIdOf(req)) }); } catch (error) { fail(res, error, 'load the Publisher'); }
};

export const putPublisher = async (req: Request, res: Response): Promise<void> => {
  try {
    const publisher = await saveSettings(userIdOf(req), req.body);
    auditInCurrent(userIdOf(req), 'publishing.settings', { kind: 'publishing', id: 'publisher', name: 'Publisher' }, 'Changed the Publisher settings');
    res.json({ success: true, publisher });
  } catch (error) { fail(res, error, 'save the Publisher'); }
};

export const putPublisherAccount = async (req: Request, res: Response): Promise<void> => {
  try {
    const publisher = await saveAccount(userIdOf(req), String(req.params.id), req.body);
    auditPublisherMode(userIdOf(req), String(req.params.id), req.body);
    res.json({ success: true, publisher });
  } catch (error) { fail(res, error, 'save the account'); }
};

export const postPublisherPause = async (req: Request, res: Response): Promise<void> => {
  try {
    const paused = (req.body as { paused?: unknown } | undefined)?.paused;
    const publisher = await setPaused(userIdOf(req), paused);
    auditInCurrent(userIdOf(req), 'publishing.settings', { kind: 'publishing', id: 'publisher', name: 'Publisher' }, paused === true ? 'Paused all posting' : 'Resumed posting');
    res.json({ success: true, publisher });
  } catch (error) { fail(res, error, 'pause the Publisher'); }
};

export const postPublisherRun = async (req: Request, res: Response): Promise<void> => {
  try { res.status(202).json({ success: true, ...(await runNow(userIdOf(req))) }); } catch (error) { fail(res, error, 'start a run'); }
};

export const getPublisherDrafts = async (req: Request, res: Response): Promise<void> => {
  try { res.json({ success: true, drafts: await listDrafts(userIdOf(req), req.query.status) }); } catch (error) { fail(res, error, 'load drafts'); }
};

export const patchPublisherDraft = async (req: Request, res: Response): Promise<void> => {
  try { res.json({ success: true, draft: await editDraft(userIdOf(req), String(req.params.id), req.body) }); } catch (error) { fail(res, error, 'change the draft'); }
};

export const postApproveDraft = async (req: Request, res: Response): Promise<void> => {
  try { res.json({ success: true, draft: await approveDraft(userIdOf(req), String(req.params.id), req.body) }); } catch (error) { fail(res, error, 'approve it'); }
};

export const postRejectDraft = async (req: Request, res: Response): Promise<void> => {
  try { res.json({ success: true, draft: await rejectDraft(userIdOf(req), String(req.params.id)) }); } catch (error) { fail(res, error, 'reject it'); }
};

export const getPublisherLog = async (req: Request, res: Response): Promise<void> => {
  try {
    const { ws } = await currentWorkspace(userIdOf(req));
    const limit = Number(req.query.limit);
    res.json({ success: true, log: await listLog(ws._id, Number.isInteger(limit) ? limit : 100) });
  } catch (error) { fail(res, error, 'load the activity'); }
};
