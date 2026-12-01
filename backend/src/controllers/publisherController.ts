import type { Request, Response } from 'express';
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

export const getPublisher = async (req: Request, res: Response): Promise<void> => {
  try { res.json({ success: true, publisher: await publisherView(userIdOf(req)) }); } catch (error) { fail(res, error, 'load the Publisher'); }
};

export const putPublisher = async (req: Request, res: Response): Promise<void> => {
  try { res.json({ success: true, publisher: await saveSettings(userIdOf(req), req.body) }); } catch (error) { fail(res, error, 'save the Publisher'); }
};

export const putPublisherAccount = async (req: Request, res: Response): Promise<void> => {
  try { res.json({ success: true, publisher: await saveAccount(userIdOf(req), String(req.params.id), req.body) }); } catch (error) { fail(res, error, 'save the account'); }
};

export const postPublisherPause = async (req: Request, res: Response): Promise<void> => {
  try { res.json({ success: true, publisher: await setPaused(userIdOf(req), (req.body as { paused?: unknown } | undefined)?.paused) }); } catch (error) { fail(res, error, 'pause the Publisher'); }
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
