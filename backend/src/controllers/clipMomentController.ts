import { Request, Response } from 'express';
import { Recording } from '../models/Project';
import { getLlm, LlmError } from '../services/llm';
import { momentAiState, scoreTake, takeMomentsWithBasis } from '../services/momentScore/takeMoments';
import { canInProject } from '../services/workspaceAccess';
import { logger } from '../utils/logger';

/**
 * Moment labels and scores (tracker viral-llm-scoring).
 * GET  /api/clips/moments?recordingId=  every candidate's label, calibrated score, why chips and reason (AI when scored, else from
 *      the transcript), and `basis`: how many of the workspace's posted clips the score's weights were learned from
 * POST /api/clips/moments/score {recordingId}  run the AI pass; 503 'ai-unavailable' while it is not set up
 * Clip rows are scoped by their denormalised userId, like the rest of /api/clips.
 */

const ID = /^[a-f0-9]{24}$/;

export const getMoments = async (req: Request, res: Response): Promise<void> => {
  const recordingId = String(req.query.recordingId ?? '');
  if (!ID.test(recordingId)) { res.status(400).json({ success: false, message: 'recordingId is required' }); return; }
  try {
    const { moments, basis } = await takeMomentsWithBasis(String(req.user!.userId), recordingId);
    res.json({ success: true, moments, basis, ai: momentAiState() });
  } catch (error) {
    logger.error('GET /api/clips/moments failed', { error: (error as Error).message });
    res.status(500).json({ success: false, message: 'Could not load the moment labels' });
  }
};

export const scoreMoments = async (req: Request, res: Response): Promise<void> => {
  const ai = momentAiState();
  if (ai.state === 'not-set-up') { res.status(503).json({ success: false, code: 'ai-unavailable', ai, message: ai.message }); return; }
  const recordingId = String((req.body as { recordingId?: unknown } | undefined)?.recordingId ?? '');
  if (!ID.test(recordingId)) { res.status(400).json({ success: false, message: 'recordingId is required' }); return; }
  try {
    const userId = String(req.user!.userId);
    const recording = await Recording.findById(recordingId).select('projectId');
    if (!recording || !(await canInProject(userId, recording.projectId, 'edit'))) {
      res.status(404).json({ success: false, message: 'Recording not found' });
      return;
    }
    const result = await scoreTake(getLlm(), userId, recordingId);
    res.json({ success: true, ...result, ai });
  } catch (error) {
    if (error instanceof LlmError) {
      const status = error.code === 'unavailable' ? 503 : error.code === 'limit' ? 402 : 502;
      res.status(status).json({ success: false, code: error.code === 'unavailable' ? 'ai-unavailable' : error.code, message: error.message });
      return;
    }
    logger.error('POST /api/clips/moments/score failed', { error: (error as Error).message });
    res.status(500).json({ success: false, message: 'Could not score the moments' });
  }
};
