import { Request, Response } from 'express';
import { Clip } from '../models/Clip';
import { logger } from '../utils/logger';
import { DIRECT_DEFAULTS, DIRECT_LIMITS, parseDirectOptions } from '../services/clipDirect/directed';
import { directAiState, DirectError, loadTake, runDirected } from '../services/clipDirect/run';
import { saveSelection } from '../services/clipDirect/save';

/**
 * Directed clipping over REST (services/clipDirect/):
 * GET  /api/clips/direct/options?recordingId=  AI state, limits, defaults
 * POST /api/clips/direct {recordingId, prompt?, minSec?, maxSec?, count?}  one run, answered in the request
 * POST /api/clips/selection {recordingId, startSec, endSec, title?}  a transcript selection as a clip
 * Access is edit rights on the take's show; the clips belong to the show's
 * owner like detection's, so they list with the rest of /api/clips.
 */

const userOf = (req: Request): string => String(req.user!.userId);

function fail(res: Response, error: unknown, what: string): void {
  if (error instanceof DirectError) { res.status(error.status).json({ success: false, message: error.message }); return; }
  logger.error(`${what} failed`, { error: (error as Error).message });
  res.status(500).json({ success: false, message: `Could not ${what}. Try again.` });
}

const ordered = async (ids: string[]) => {
  const rows = await Clip.find({ _id: { $in: ids } }).select('-autoFrameCache');
  return ids.map((id) => rows.find((r) => String(r._id) === id)).filter(Boolean);
};

export const getDirectOptions = (_req: Request, res: Response): void => {
  res.json({ success: true, ai: directAiState(), limits: DIRECT_LIMITS, defaults: DIRECT_DEFAULTS });
};

export const postDirect = async (req: Request, res: Response): Promise<void> => {
  const opts = parseDirectOptions(req.body);
  if (!opts.ok) { res.status(400).json({ success: false, message: opts.message }); return; }
  try {
    const { run, clipIds } = await runDirected(userOf(req), (req.body as { recordingId?: unknown }).recordingId, opts.value);
    res.json({ success: true, run, clips: await ordered(clipIds) });
  } catch (error) { fail(res, error, 'find clips'); }
};

export const postSelection = async (req: Request, res: Response): Promise<void> => {
  try {
    const take = await loadTake(userOf(req), (req.body as { recordingId?: unknown } | undefined)?.recordingId);
    const r = await saveSelection(take, req.body);
    if (!r.ok) { res.status(400).json({ success: false, message: r.message }); return; }
    res.status(201).json({ success: true, clip: (await ordered([r.id]))[0] });
  } catch (error) { fail(res, error, 'make the clip'); }
};
