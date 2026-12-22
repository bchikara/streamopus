import { Request, Response } from 'express';
import mongoose from 'mongoose';
import { ownedRecording } from '../services/editSource';
import { actionFor, editFor } from '../services/workspaceAccess';
import { askAssist, AssistError, markApplied } from '../services/editAssist/run';
import { applyProposals } from '../services/editAssist/apply';
import { setFakeModel } from '../services/editAssist/devModel';
import { logger } from '../utils/logger';

/**
 * "Ask the editor" (services/editAssist/).
 * POST /api/edits/:id/assist {prompt}                  proposals for one request; nothing changes
 * POST /api/edits/:id/assist/:runId/applied {ids}      the person applied these proposals
 * POST /api/edits/:id/assist/:runId/apply {ids}        the server applies them (Ask Cue; services/editAssist/apply.ts)
 * POST /api/dev/assist/model {answer|null}             tests only: a fixed model answer for the caller
 * Anyone who may edit the edit's show; anything else is 404.
 */

const userOf = (req: Request): string => String(req.user?.userId);

function fail(res: Response, error: unknown, what: string): void {
  if (error instanceof AssistError) { res.status(error.status).json({ success: false, code: error.code, message: error.message }); return; }
  logger.error(`${what} failed`, error as Error);
  res.status(500).json({ success: false, message: 'The assistant could not answer. Try again.' });
}

export const postAssist = async (req: Request, res: Response): Promise<void> => {
  try {
    const userId = userOf(req);
    const edit = await editFor<{ _id: mongoose.Types.ObjectId; name?: string; recordingId: mongoose.Types.ObjectId }>(req.params.id, userId, actionFor(req), 'name recordingId');
    const recording = edit ? await ownedRecording(String(edit.recordingId), userId, actionFor(req)) : null;
    if (!edit || !recording) { res.status(404).json({ success: false, message: 'Not found' }); return; }
    const answer = await askAssist(userId, edit, recording, (req.body as { prompt?: unknown } | undefined)?.prompt);
    res.json({ success: true, ...answer });
  } catch (error) {
    fail(res, error, 'postAssist');
  }
};

export const postAssistApplied = async (req: Request, res: Response): Promise<void> => {
  try {
    const userId = userOf(req);
    const edit = await editFor<{ _id: mongoose.Types.ObjectId }>(req.params.id, userId, actionFor(req), '_id');
    if (!edit) { res.status(404).json({ success: false, message: 'Not found' }); return; }
    const out = await markApplied(userId, String(edit._id), req.params.runId, (req.body as { ids?: unknown } | undefined)?.ids);
    res.json({ success: true, ...out });
  } catch (error) {
    fail(res, error, 'postAssistApplied');
  }
};

/** POST /api/edits/:id/assist/:runId/apply {ids}: cuts written to the edit (a version kept first), chapters to the take. */
export const postAssistApply = async (req: Request, res: Response): Promise<void> => {
  try {
    res.json({ success: true, ...(await applyProposals(userOf(req), req.params.id, req.params.runId, (req.body as { ids?: unknown } | undefined)?.ids)) });
  } catch (error) {
    fail(res, error, 'postAssistApply');
  }
};

export const postFakeModel = async (req: Request, res: Response): Promise<void> => {
  const answer = (req.body as { answer?: unknown } | undefined)?.answer;
  setFakeModel(userOf(req), answer === undefined ? null : answer);
  res.json({ success: true });
};
