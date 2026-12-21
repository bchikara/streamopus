import { Request, Response } from 'express';
import mongoose from 'mongoose';
import { cleanupFor } from '../services/editCleanup';
import { buildEditSource, ownedRecording, type OwnedRecording } from '../services/editSource';
import { oneSource } from '../services/editSources';
import { sourceShots } from '../services/editShots';
import { DEFAULT_KEEP, DEFAULT_MIN_SILENCE } from '../utils/cleanupDetect';
import { DEFAULT_MIN_BORING } from '../utils/boringDetect';
import { logger } from '../utils/logger';
import { actionFor, editFor } from '../services/workspaceAccess';

const MIN_SILENCE_RANGE = [0.3, 30] as const;
const MAX_KEEP = 2;
const MIN_BORING_RANGE = [2, 60] as const;
/** Added sources one request may name (utils/editSchema.ts MAX_SOURCES). */
const MAX_SOURCES = 50;

/** A plain number from the query held to a range, or the default when it is missing or not a number. */
function numberIn(raw: unknown, fallback: number, lo: number, hi: number): number {
  const n = typeof raw === 'string' && /^\d+(\.\d+)?$/.test(raw) ? Number(raw) : Number.NaN;
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : fallback;
}
const on = (raw: unknown) => raw === '1' || raw === 'true';
/** `sources=id,id`: recording ids, each checked against the take's show by the service. */
export const idsOf = (raw: unknown): string[] => (typeof raw === 'string' ? Array.from(new Set(raw.split(',').filter((x) => mongoose.Types.ObjectId.isValid(x)))).slice(0, MAX_SOURCES) : []);

/** The edit's take when the edit is the caller's, else null. */
export async function editTake(req: Request): Promise<OwnedRecording | null> {
  const userId = String(req.user?.userId);
  const id = req.params.id;
  const edit = await editFor<{ recordingId: mongoose.Types.ObjectId }>(id, userId, actionFor(req), 'recordingId');
  return edit ? ownedRecording(String(edit.recordingId), userId, actionFor(req)) : null;
}

/**
 * GET /api/edits/:id/cleanup?fillers=1&silences=1&minSilence=1.2&keep=0.4[&hedges=1][&retakes=1][&boring=1&minBoring=4][&sources=id,id]
 * Suggestions for the edit's take (owner only; anything else answers 404):
 * filler words and repeats (and retakes when asked), silences at least
 * `minSilence` seconds long with `keep` seconds of pause left in, and with
 * `boring` the pauses of at least `minBoring` seconds where the picture is
 * still too (`boringState` 'preparing' while the picture is still being
 * read: ask again). With neither `fillers` nor `silences` given, both are
 * returned. `sources` adds the same for each added take or file of the show,
 * in `sources[]`, each in its own seconds. 202 {status:'preparing'} while a
 * waveform is still being drawn: ask again in a moment.
 */
export const getEditCleanup = async (req: Request, res: Response): Promise<void> => {
  try {
    const recording = await editTake(req);
    if (!recording) { res.status(404).json({ success: false, message: 'Not found' }); return; }

    const both = req.query.fillers === undefined && req.query.silences === undefined;
    const minSilence = numberIn(req.query.minSilence, DEFAULT_MIN_SILENCE, MIN_SILENCE_RANGE[0], MIN_SILENCE_RANGE[1]);
    const keep = Math.min(numberIn(req.query.keep, DEFAULT_KEEP, 0, MAX_KEEP), Math.max(0, minSilence - 0.1));
    const minBoring = numberIn(req.query.minBoring, DEFAULT_MIN_BORING, MIN_BORING_RANGE[0], MIN_BORING_RANGE[1]);
    const answer = await cleanupFor(recording, {
      fillers: both || on(req.query.fillers), silences: both || on(req.query.silences), hedges: on(req.query.hedges), minSilence, keep,
      retakes: on(req.query.retakes), boring: on(req.query.boring), minBoring, sources: idsOf(req.query.sources),
    }, { userId: String(req.user?.userId) });
    if (answer.status === 'preparing') { res.status(202).json({ success: true, status: 'preparing' }); return; }
    const { status: _status, ...found } = answer;
    res.json({ success: true, ...found, minSilence, keep, minBoring });
  } catch (error) {
    logger.error('getEditCleanup failed', error as Error);
    res.status(500).json({ success: false, message: 'Could not look for things to clean up' });
  }
};

/**
 * GET /api/edits/:id/shots[?sources=id,id]
 * Where the picture of the take and of each added take or file changes shot,
 * in each one's own seconds: {sources: [{id, status, cuts?}]}, the take first.
 * status 'preparing' while a file is still being read (ask again), 'none'
 * when a source has no single picture to read.
 */
export const getEditShots = async (req: Request, res: Response): Promise<void> => {
  try {
    const recording = await editTake(req);
    if (!recording) { res.status(404).json({ success: false, message: 'Not found' }); return; }
    const viewer = { userId: String(req.user?.userId) };
    const added = await Promise.all(idsOf(req.query.sources).map((id) => oneSource(recording, id, viewer)));
    const all = [await buildEditSource(recording), ...added.filter((s) => s !== null)];
    const sources = await Promise.all(all.map(async (s) => ({ id: s.recordingId, ...(await sourceShots(s)) })));
    res.json({ success: true, sources });
  } catch (error) {
    logger.error('getEditShots failed', error as Error);
    res.status(500).json({ success: false, message: 'Could not read the shots' });
  }
};
