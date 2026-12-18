import type { Request, Response } from 'express';
import { logger } from '../utils/logger';
import { readCopy, scoreCopy } from '../utils/seoRules';
import { getLlm, LlmError } from '../services/llm';
import { fixCopy } from '../services/seo/seoFix';
import { keywordSourceFor, readSourceRef } from '../services/seo/seoSource';
import { InboxError } from '../services/engage/inbox';
import { readWithAi, scopeOf, sentimentSummary } from '../services/engage/sentiment';

/**
 * Post copy checks and "Fix it" (`/api/seo`), and the comment sentiment
 * summary (`/api/engage/sentiment`) (ana-seo-sentiment). Signed-in full
 * accounts; sentiment is editors and up of the current workspace, like the
 * comment inbox it reads.
 */

const userIdOf = (req: Request): string => String(req.user?.userId);

/** POST /api/seo/score {platform, title, description, tags, keyword?, hasChapters?, chaptersOn?, captions?} */
export const postSeoScore = (req: Request, res: Response): void => {
  const copy = readCopy(req.body);
  if (!copy) { res.status(400).json({ success: false, message: 'Name a platform: youtube, tiktok, instagram, facebook, linkedin or x.' }); return; }
  res.json({ success: true, report: scoreCopy(copy) });
};

/**
 * POST /api/seo/fix {...copy, mode?: 'ai'|'rules', source?: {kind: clip|export, id}}: the rewritten fields, who
 * wrote them and the new checklist. With a source the caller may view, its transcript picks the keyword and gives true detail.
 */
export const postSeoFix = async (req: Request, res: Response): Promise<void> => {
  const copy = readCopy(req.body);
  if (!copy) { res.status(400).json({ success: false, message: 'Name a platform: youtube, tiktok, instagram, facebook, linkedin or x.' }); return; }
  const mode = (req.body as { mode?: unknown }).mode === 'rules' ? 'rules' : 'ai';
  try {
    const llm = getLlm();
    const src = await keywordSourceFor(userIdOf(req), readSourceRef(req.body));
    res.json({ success: true, ai: llm.available, ...(await fixCopy(llm, userIdOf(req), copy, mode, src)) });
  } catch (error) {
    logger.error('POST /api/seo/fix failed', { error: (error as Error).message });
    res.status(500).json({ success: false, message: 'Could not fix the copy. Try again.' });
  }
};

function fail(res: Response, error: unknown, what: string): void {
  if (error instanceof InboxError) { res.status(error.status).json({ success: false, code: error.code || undefined, message: error.message }); return; }
  if (error instanceof LlmError) {
    const status = error.code === 'unavailable' ? 503 : error.code === 'limit' ? 402 : 502;
    res.status(status).json({ success: false, code: error.code === 'unavailable' ? 'ai-unavailable' : error.code, message: error.message });
    return;
  }
  logger.error(`Sentiment: ${what} failed`, { error: (error as Error).message });
  res.status(500).json({ success: false, message: `Could not ${what}. Try again.` });
}

/** GET /api/engage/sentiment[?show=|?post=] */
export const getSentiment = async (req: Request, res: Response): Promise<void> => {
  try {
    res.json({ success: true, ai: getLlm().available, ...(await sentimentSummary(userIdOf(req), scopeOf(req.query))) });
  } catch (error) { fail(res, error, 'load the comment mood'); }
};

/** POST /api/engage/sentiment/read {show?|post?}: the next 50 comments read by the model. */
export const postSentimentRead = async (req: Request, res: Response): Promise<void> => {
  try {
    res.json({ success: true, ...(await readWithAi(getLlm(), userIdOf(req), scopeOf((req.body ?? {}) as Record<string, unknown>))) });
  } catch (error) { fail(res, error, 'read the comments with AI'); }
};
