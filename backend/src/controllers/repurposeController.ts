import { Request, Response } from 'express';
import { getLlm, LlmError, LLM_UNAVAILABLE_MESSAGE } from '../services/llm';
import {
  episodesOfTake, generateDraft, isRepurposeKind, listDrafts, pushShowNotes, restoreVersion, saveDraftBody,
} from '../services/repurpose/repurposeService';
import { logger } from '../utils/logger';
import { ownedRecording } from './chapterController';
import { buildPack } from '../services/repurpose/pack';

/**
 * Show notes, blog post, newsletter and posts made from a take, over REST
 * (services/repurpose/). GET always answers, with `available` saying whether
 * AI writing is set up; `mode: 'ai'` without a key is 503 `ai-unavailable`,
 * while `mode: 'starter'` (no AI, from the transcript and chapters) always works.
 */

const notFound = (res: Response): void => { res.status(404).json({ success: false, message: 'Not found' }); };
const badKind = (res: Response): void => { res.status(400).json({ success: false, message: 'Unknown kind of draft' }); };
const userOf = (req: Request): string => String(req.user?.userId);

/** GET /api/recordings/:id/repurpose: every draft, whether AI writing is on, and the podcast episodes of this take. */
export const getRepurpose = async (req: Request, res: Response): Promise<void> => {
  try {
    const recording = await ownedRecording(req);
    if (!recording) { notFound(res); return; }
    const id = String(recording._id);
    const available = getLlm().available;
    const [drafts, episodes] = await Promise.all([listDrafts(id), episodesOfTake(id, userOf(req))]);
    res.json({ success: true, available, message: available ? undefined : LLM_UNAVAILABLE_MESSAGE, drafts, episodes });
  } catch (error) {
    logger.error('getRepurpose failed', error as Error);
    res.status(500).json({ success: false, message: 'Could not load the drafts' });
  }
};

const REFUSALS = {
  edited: [409, 'You changed this draft. Writing it again keeps your text in the history.'],
  'no-transcript': [409, 'Make the transcript first. Every draft comes from it.'],
  'no-speech': [409, 'No speech was found in this take, so there is nothing to write from.'],
} as const;

function sendLlmError(res: Response, e: LlmError): void {
  if (e.code === 'unavailable') { res.status(503).json({ success: false, code: 'ai-unavailable', message: LLM_UNAVAILABLE_MESSAGE }); return; }
  if (e.code === 'limit') { res.status(402).json({ success: false, code: 'limit', limit: 'ai-writing', message: e.message }); return; }
  if (e.code === 'overloaded') { res.status(503).json({ success: false, code: 'busy', message: e.message }); return; }
  logger.warn('Repurpose writing failed', { code: e.code, status: e.status, error: e.message });
  res.status(502).json({ success: false, code: e.code, message: 'Could not write this draft this time. Try again, or make a starter without AI.' });
}

/** POST /api/recordings/:id/repurpose/:kind/generate {mode: 'ai'|'starter', replace?}. */
export const generateRepurpose = async (req: Request, res: Response): Promise<void> => {
  try {
    const kind = req.params.kind;
    if (!isRepurposeKind(kind)) { badKind(res); return; }
    const b = (req.body ?? {}) as { mode?: unknown; replace?: unknown };
    const mode = b.mode === 'starter' ? 'starter' : 'ai';
    const llm = getLlm();
    if (mode === 'ai' && !llm.available) { sendLlmError(res, new LlmError('unavailable', LLM_UNAVAILABLE_MESSAGE)); return; }
    const recording = await ownedRecording(req);
    if (!recording) { notFound(res); return; }
    const made = await generateDraft(String(recording._id), userOf(req), kind, { mode, llm, replaceEdited: b.replace === true });
    if (made.ok) { res.json({ success: true, available: llm.available, draft: made.draft }); return; }
    const [status, message] = REFUSALS[made.reason];
    res.status(status).json({ success: false, code: made.reason, message });
  } catch (error) {
    if (error instanceof LlmError) { sendLlmError(res, error); return; }
    logger.error('generateRepurpose failed', error as Error);
    res.status(500).json({ success: false, message: 'Could not write this draft' });
  }
};

/** PATCH /api/recordings/:id/repurpose/:kind {body}: the owner's text. */
export const patchRepurpose = async (req: Request, res: Response): Promise<void> => {
  try {
    const kind = req.params.kind;
    if (!isRepurposeKind(kind)) { badKind(res); return; }
    const recording = await ownedRecording(req);
    if (!recording) { notFound(res); return; }
    const saved = await saveDraftBody(String(recording._id), kind, req.body);
    if (!saved.ok) { res.status(saved.status).json({ success: false, message: saved.message }); return; }
    res.json({ success: true, draft: saved.draft });
  } catch (error) {
    logger.error('patchRepurpose failed', error as Error);
    res.status(500).json({ success: false, message: 'Could not save that change' });
  }
};

/** POST /api/recordings/:id/repurpose/:kind/restore {version}: put an earlier text back. */
export const restoreRepurpose = async (req: Request, res: Response): Promise<void> => {
  try {
    const kind = req.params.kind;
    if (!isRepurposeKind(kind)) { badKind(res); return; }
    const recording = await ownedRecording(req);
    if (!recording) { notFound(res); return; }
    const saved = await restoreVersion(String(recording._id), kind, (req.body as { version?: unknown } | undefined)?.version);
    if (!saved.ok) { res.status(saved.status).json({ success: false, message: saved.message }); return; }
    res.json({ success: true, draft: saved.draft });
  } catch (error) {
    logger.error('restoreRepurpose failed', error as Error);
    res.status(500).json({ success: false, message: 'Could not restore that version' });
  }
};

/** POST /api/recordings/:id/repurpose/show-notes/episode {episodeId}: copy the show notes into the episode description. */
export const pushRepurposeNotes = async (req: Request, res: Response): Promise<void> => {
  try {
    const recording = await ownedRecording(req);
    if (!recording) { notFound(res); return; }
    const pushed = await pushShowNotes(String(recording._id), userOf(req), (req.body as { episodeId?: unknown } | undefined)?.episodeId);
    if (!pushed.ok) { res.status(pushed.status).json({ success: false, message: pushed.message }); return; }
    res.json({ success: true, draft: pushed.draft, episodeId: pushed.episodeId });
  } catch (error) {
    logger.error('pushRepurposeNotes failed', error as Error);
    res.status(500).json({ success: false, message: 'Could not update the episode' });
  }
};

/**
 * GET /api/recordings/:id/repurpose/pack: one ZIP of the written drafts and the caller's quote cards of this take
 * (services/repurpose/pack.ts). A download of what exists: nothing is written, so no AI or plan check.
 */
export const downloadRepurposePack = async (req: Request, res: Response): Promise<void> => {
  try {
    const recording = await ownedRecording(req);
    if (!recording) { notFound(res); return; }
    const pack = await buildPack(String(recording._id), userOf(req));
    if (!pack) { res.status(409).json({ success: false, code: 'empty', message: 'Nothing to download yet. Write a draft or make a quote card first.' }); return; }
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', 'attachment; filename="cue-pack.zip"');
    res.setHeader('Cache-Control', 'no-store');
    res.send(pack.zip);
  } catch (error) {
    logger.error('downloadRepurposePack failed', error as Error);
    res.status(500).json({ success: false, message: 'Could not make the pack' });
  }
};
