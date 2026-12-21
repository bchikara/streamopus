import { Request, Response } from 'express';
import { editTake, idsOf } from './editCleanupController';
import { buildEditSource } from '../services/editSource';
import { oneSource } from '../services/editSources';
import { retakesFor, sourceRetakes, wordsOf } from '../services/editRetakes';
import { refineRetakes } from '../services/retakeRefine';
import { getLlm, LlmError, LLM_UNAVAILABLE_MESSAGE } from '../services/llm';
import { logger } from '../utils/logger';
import { comingSoon } from '../utils/comingSoon';

/** The calm line the editor shows when the optional AI check cannot run. */
const AI_OFF = comingSoon('AI review');

/**
 * GET /api/edits/:id/retakes[?sources=id,id]
 * Retakes (groups of attempts with the one to keep) and stretches to tighten,
 * for the edit's take and each added source, each in its own seconds and word
 * numbers: {retakes, dull, levels, version, hasWords, sources: [...], ai}.
 * Owner only (anything else is 404). Found from the words and sound alone;
 * `ai.available` says whether the optional AI check can run.
 */
export const getEditRetakes = async (req: Request, res: Response): Promise<void> => {
  try {
    const recording = await editTake(req);
    if (!recording) { res.status(404).json({ success: false, message: 'Not found' }); return; }
    const found = await retakesFor(recording, idsOf(req.query.sources), { userId: String(req.user?.userId) });
    const available = getLlm().available;
    res.json({ success: true, ...found.main, sources: found.sources, ai: { available, ...(available ? {} : { message: AI_OFF }) } });
  } catch (error) {
    logger.error('getEditRetakes failed', error as Error);
    res.status(500).json({ success: false, message: 'Could not look for retakes' });
  }
};

/**
 * POST /api/edits/:id/retakes/refine {source?}
 * The optional AI check of one source's retakes (the take when `source` is
 * not given): {verdicts: [{id, retake, keep}]}. 503 'ai-unavailable' when no
 * model is set up.
 */
export const refineEditRetakes = async (req: Request, res: Response): Promise<void> => {
  try {
    const llm = getLlm();
    if (!llm.available) { res.status(503).json({ success: false, code: 'ai-unavailable', message: AI_OFF }); return; }
    const recording = await editTake(req);
    if (!recording) { res.status(404).json({ success: false, message: 'Not found' }); return; }
    const raw = (req.body as { source?: unknown } | undefined)?.source;
    const source = typeof raw === 'string' && raw !== String(recording._id) ? await oneSource(recording, raw, { userId: String(req.user?.userId) }) : await buildEditSource(recording);
    if (!source) { res.status(404).json({ success: false, message: 'Not found' }); return; }
    const found = await sourceRetakes(source);
    const verdicts = await refineRetakes(llm, String(req.user?.userId), found.retakes, await wordsOf(source.recordingId));
    res.json({ success: true, version: found.version, verdicts });
  } catch (error) {
    if (error instanceof LlmError) {
      if (error.code === 'unavailable') { res.status(503).json({ success: false, code: 'ai-unavailable', message: LLM_UNAVAILABLE_MESSAGE }); return; }
      if (error.code === 'limit') { res.status(402).json({ success: false, code: 'limit', message: error.message }); return; }
      logger.warn('Retake AI check failed', { code: error.code, error: error.message });
      res.status(502).json({ success: false, code: error.code, message: 'The AI check did not answer this time. The suggestions below still stand.' });
      return;
    }
    logger.error('refineEditRetakes failed', error as Error);
    res.status(500).json({ success: false, message: 'Could not check the retakes' });
  }
};
