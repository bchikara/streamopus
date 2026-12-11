import { Request, Response } from 'express';
import { getLlm, LlmError, LLM_UNAVAILABLE_MESSAGE } from '../services/llm';
import { generateMetadata, getMetadata, saveMetadataEdits } from '../services/metadata/metadataService';
import { logger } from '../utils/logger';
import { ownedRecording } from './chapterController';

/**
 * A take's titles, description and per-platform copy over REST, for the
 * Library (owner only). GET always answers, with `available` saying whether
 * AI writing is set up here; generating without a key answers 503.
 */

const notFound = (res: Response): void => { res.status(404).json({ success: false, message: 'Not found' }); };

/** GET /api/recordings/:id/metadata: the draft (or null) and whether AI writing is on. */
export const getRecordingMetadata = async (req: Request, res: Response): Promise<void> => {
  try {
    const recording = await ownedRecording(req);
    if (!recording) { notFound(res); return; }
    const available = getLlm().available;
    res.json({ success: true, available, message: available ? undefined : LLM_UNAVAILABLE_MESSAGE, metadata: await getMetadata(String(recording._id)) });
  } catch (error) {
    logger.error('getRecordingMetadata failed', error as Error);
    res.status(500).json({ success: false, message: 'Could not load the titles and description' });
  }
};

const REFUSALS = {
  edited: [409, 'You changed this copy. Writing it again replaces your changes.'],
  'no-transcript': [409, 'Make the transcript first. The titles and description come from it.'],
  'no-speech': [409, 'No speech was found in this take, so there is nothing to write from.'],
} as const;

function sendLlmError(res: Response, e: LlmError): void {
  if (e.code === 'unavailable') { res.status(503).json({ success: false, code: 'ai-unavailable', message: LLM_UNAVAILABLE_MESSAGE }); return; }
  if (e.code === 'limit') { res.status(402).json({ success: false, code: 'limit', limit: 'ai-writing', message: e.message }); return; }
  if (e.code === 'overloaded') { res.status(503).json({ success: false, code: 'busy', message: e.message }); return; }
  logger.warn('Metadata writing failed', { code: e.code, status: e.status, error: e.message });
  res.status(502).json({ success: false, code: e.code, message: 'Could not write the titles and description this time. Try again.' });
}

/**
 * POST /api/recordings/:id/metadata/generate {replace?, mode?: 'ai'|'starter'}: write a new draft
 * from the transcript. 'ai' (the default) needs the key (503 without); 'starter' writes from the
 * transcript's own words with no AI, always available.
 */
export const generateRecordingMetadata = async (req: Request, res: Response): Promise<void> => {
  try {
    const llm = getLlm();
    const body = (req.body ?? {}) as { replace?: unknown; mode?: unknown };
    const mode = body.mode === 'starter' ? 'starter' : 'ai';
    if (mode === 'ai' && !llm.available) { sendLlmError(res, new LlmError('unavailable', LLM_UNAVAILABLE_MESSAGE)); return; }
    const recording = await ownedRecording(req);
    if (!recording) { notFound(res); return; }
    const made = await generateMetadata(mode === 'ai' ? llm : null, String(recording._id), String(req.user?.userId), { replaceEdited: body.replace === true, mode });
    if (made.ok) { res.json({ success: true, available: llm.available, metadata: made.metadata }); return; }
    const [status, message] = REFUSALS[made.reason];
    res.status(status).json({ success: false, code: made.reason, message });
  } catch (error) {
    if (error instanceof LlmError) { sendLlmError(res, error); return; }
    logger.error('generateRecordingMetadata failed', error as Error);
    res.status(500).json({ success: false, message: 'Could not write the titles and description' });
  }
};

/** PATCH /api/recordings/:id/metadata {chosenTitle?, description?, tags?, platforms?}: save the owner's edits. */
export const patchRecordingMetadata = async (req: Request, res: Response): Promise<void> => {
  try {
    const recording = await ownedRecording(req);
    if (!recording) { notFound(res); return; }
    const saved = await saveMetadataEdits(String(recording._id), req.body);
    if (!saved.ok) { res.status(saved.status).json({ success: false, message: saved.message }); return; }
    res.json({ success: true, available: getLlm().available, metadata: saved.metadata });
  } catch (error) {
    logger.error('patchRecordingMetadata failed', error as Error);
    res.status(500).json({ success: false, message: 'Could not save that change' });
  }
};
