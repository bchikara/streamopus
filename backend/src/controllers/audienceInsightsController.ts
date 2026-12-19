import type { Request, Response } from 'express';
import { logger } from '../utils/logger';
import { audienceView } from '../services/social/audience/audience';
import { addCompetitor, listCompetitors, removeCompetitor } from '../services/social/competitors/competitors';
import { CompetitorError, competitorDeps } from '../services/social/competitors/access';

/**
 * Publish > Audience (social-demographics-competitors): who watches each
 * connected account, and the public channels the workspace follows next to
 * its own. Any member of the current workspace reads; editors and up add
 * and remove followed channels.
 */

const userIdOf = (req: Request): string => String(req.user?.userId);

function fail(res: Response, error: unknown, what: string): void {
  if (error instanceof CompetitorError) { res.status(error.status).json({ success: false, code: error.code || undefined, message: error.message }); return; }
  logger.error(`Audience: ${what} failed`, { error: (error as Error).message });
  res.status(500).json({ success: false, message: `Could not ${what}. Try again.` });
}

/** GET /api/social/audience */
export const getAudience = async (req: Request, res: Response): Promise<void> => {
  try { res.json({ success: true, accounts: await audienceView(userIdOf(req)) }); } catch (error) { fail(res, error, 'load the audience'); }
};

/** GET /api/social/competitors */
export const getCompetitors = async (req: Request, res: Response): Promise<void> => {
  try { res.json({ success: true, ...(await listCompetitors(userIdOf(req), competitorDeps())) }); } catch (error) { fail(res, error, 'load the channels you follow'); }
};

/** POST /api/social/competitors {channel, platform?}: YouTube (default) channel id, @handle or link; Instagram or X username or link. */
export const postCompetitor = async (req: Request, res: Response): Promise<void> => {
  try {
    const body = req.body as { channel?: unknown; platform?: unknown } | undefined;
    const channel = await addCompetitor(userIdOf(req), body?.channel, competitorDeps(), body?.platform);
    res.status(201).json({ success: true, channel });
  } catch (error) { fail(res, error, 'add the channel'); }
};

/** DELETE /api/social/competitors/:id */
export const deleteCompetitor = async (req: Request, res: Response): Promise<void> => {
  try { await removeCompetitor(userIdOf(req), req.params.id); res.json({ success: true }); } catch (error) { fail(res, error, 'remove the channel'); }
};
