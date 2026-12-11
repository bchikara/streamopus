import type { Request, Response } from 'express';
import { logger } from '../utils/logger';
import { PostError } from '../services/social/posts';
import { InsightError, overview, postDetail, recordingRollup, scoringInsight } from '../services/social/metrics/insights';
import { PerformanceRefusal, contentPerformance, contentPerformanceCsv } from '../services/social/metrics/performance';

/**
 * Results of published posts over REST (services/social/metrics/). Any
 * member of the workspace may read them; they are the workspace's posts.
 *   GET /api/social/insights?from=YYYY-MM-DD&to=YYYY-MM-DD   overview (default: last 28 days)
 *   GET /api/social/insights/posts/:id                        one post's trend
 *   GET /api/social/insights/recordings/:id                   everything posted from one take
 *   GET /api/social/insights/scoring                          moment score vs views a week in
 *   GET /api/social/performance?from&to                        every post across platforms, rollups, top, what worked
 *   GET /api/social/performance.csv?from&to                    the same rows as CSV (editors and up)
 */

const userIdOf = (req: Request): string => String(req.user?.userId);

function fail(res: Response, error: unknown, what: string): void {
  if (error instanceof InsightError || error instanceof PostError || error instanceof PerformanceRefusal) { res.status(error.status).json({ success: false, message: error.message }); return; }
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

export const getPerformance = async (req: Request, res: Response): Promise<void> => {
  try { res.json({ success: true, ...(await contentPerformance(userIdOf(req), { from: req.query.from, to: req.query.to })) }); } catch (error) { fail(res, error, 'content performance'); }
};

export const getPerformanceCsv = async (req: Request, res: Response): Promise<void> => {
  try {
    const { csv, name } = await contentPerformanceCsv(userIdOf(req), { from: req.query.from, to: req.query.to });
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${name}"`);
    res.setHeader('Cache-Control', 'no-store');
    res.send(csv);
  } catch (error) { fail(res, error, 'the CSV'); }
};
