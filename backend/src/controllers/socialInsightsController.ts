import type { Request, Response } from 'express';
import { logger } from '../utils/logger';
import { PostError } from '../services/social/posts';
import { InsightError, overview, postDetail, recordingRollup, scoringInsight } from '../services/social/metrics/insights';

/**
 * Results of published posts over REST (services/social/metrics/). Any
 * member of the workspace may read them; they are the workspace's posts.
 *   GET /api/social/insights?from=YYYY-MM-DD&to=YYYY-MM-DD   overview (default: last 28 days)
 *   GET /api/social/insights/posts/:id                        one post's trend
 *   GET /api/social/insights/recordings/:id                   everything posted from one take
 *   GET /api/social/insights/scoring                          moment score vs views a week in
 */

const userIdOf = (req: Request): string => String(req.user?.userId);

function fail(res: Response, error: unknown, what: string): void {
  if (error instanceof InsightError || error instanceof PostError) { res.status(error.status).json({ success: false, message: error.message }); return; }
  logger.error(`${what} failed`, error as Error);
  res.status(500).json({ success: false, message: `Could not load ${what}. Try again.` });
}

export const getInsights = async (req: Request, res: Response): Promise<void> => {
  try { res.json({ success: true, ...(await overview(userIdOf(req), { from: req.query.from, to: req.query.to })) }); } catch (error) { fail(res, error, 'results'); }
};

export const getPostInsights = async (req: Request, res: Response): Promise<void> => {
  try { res.json({ success: true, ...(await postDetail(userIdOf(req), String(req.params.id))) }); } catch (error) { fail(res, error, "this post's results"); }
};

export const getRecordingInsights = async (req: Request, res: Response): Promise<void> => {
  try { res.json({ success: true, ...(await recordingRollup(userIdOf(req), String(req.params.id))) }); } catch (error) { fail(res, error, "this recording's results"); }
};

export const getScoringInsights = async (req: Request, res: Response): Promise<void> => {
  try { res.json({ success: true, ...(await scoringInsight(userIdOf(req))) }); } catch (error) { fail(res, error, 'the moment score check'); }
};
