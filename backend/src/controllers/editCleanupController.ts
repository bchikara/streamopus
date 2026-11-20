import { Request, Response } from 'express';
import mongoose from 'mongoose';
import { Edit } from '../models/Project';
import { cleanupFor } from '../services/editCleanup';
import { ownedRecording } from '../services/editSource';
import { DEFAULT_KEEP, DEFAULT_MIN_SILENCE } from '../utils/cleanupDetect';
import { logger } from '../utils/logger';

const MIN_SILENCE_RANGE = [0.3, 30] as const;
const MAX_KEEP = 2;

/** A plain number from the query held to a range, or the default when it is missing or not a number. */
function numberIn(raw: unknown, fallback: number, lo: number, hi: number): number {
  const n = typeof raw === 'string' && /^\d+(\.\d+)?$/.test(raw) ? Number(raw) : Number.NaN;
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : fallback;
}
const on = (raw: unknown) => raw === '1' || raw === 'true';

/**
 * GET /api/edits/:id/cleanup?fillers=1&silences=1&minSilence=1.2&keep=0.4[&hedges=1]
 * Suggestions for the edit's take (owner only; anything else answers 404):
 * filler words and repeats, and silences at least `minSilence` seconds long
 * with `keep` seconds of pause left in. With neither `fillers` nor `silences`
 * given, both are returned. 202 {status:'preparing'} while the take's
 * waveforms are still being drawn: ask again in a moment.
 */
export const getEditCleanup = async (req: Request, res: Response): Promise<void> => {
  try {
    const userId = String(req.user?.userId);
    const id = req.params.id;
    const edit = typeof id === 'string' && mongoose.Types.ObjectId.isValid(id) && mongoose.Types.ObjectId.isValid(userId)
      ? await Edit.findOne({ _id: id, userId }).select('recordingId').lean<{ recordingId: mongoose.Types.ObjectId }>()
      : null;
    const recording = edit && await ownedRecording(String(edit.recordingId), userId);
    if (!edit || !recording) { res.status(404).json({ success: false, message: 'Not found' }); return; }

    const both = req.query.fillers === undefined && req.query.silences === undefined;
    const minSilence = numberIn(req.query.minSilence, DEFAULT_MIN_SILENCE, MIN_SILENCE_RANGE[0], MIN_SILENCE_RANGE[1]);
    const keep = Math.min(numberIn(req.query.keep, DEFAULT_KEEP, 0, MAX_KEEP), Math.max(0, minSilence - 0.1));
    const answer = await cleanupFor(recording, { fillers: both || on(req.query.fillers), silences: both || on(req.query.silences), hedges: on(req.query.hedges), minSilence, keep });
    if (answer.status === 'preparing') { res.status(202).json({ success: true, status: 'preparing' }); return; }
    res.json({ success: true, fillers: answer.fillers, silences: answer.silences, language: answer.language, fillersSupported: answer.fillersSupported, silencesSupported: answer.silencesSupported, minSilence, keep });
  } catch (error) {
    logger.error('getEditCleanup failed', error as Error);
    res.status(500).json({ success: false, message: 'Could not look for things to clean up' });
  }
};
