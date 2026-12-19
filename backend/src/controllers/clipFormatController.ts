import { Request, Response } from 'express';
import { Clip } from '../models/Clip';
import { Transcript, type ITranscriptWord } from '../models/Transcript';
import { validateRange } from '../services/clipAdjustService';
import { fitClip, targetsOf } from '../services/clipFormatService';
import { findClipSourceTrack } from '../services/clipSource';
import { cleanTargets, clipMaxSec } from '../utils/platformFormats';
import { logger } from '../utils/logger';
import { present } from './clipAdjustController';

/**
 * Platform formats of a clip (REST, owner only): where it will be posted, and
 * Trim to fit when it is longer than one of them takes. Nothing is cut here;
 * the shapes are made on the next Keep (queues/clipRenderQueue).
 *
 * Reference: Opus Clip and CapCut pick the platforms per clip and warn when a
 * clip runs over; we never shorten one without the person pressing Trim to fit.
 */

const isId = (v: unknown): v is string => typeof v === 'string' && /^[a-f0-9]{24}$/.test(v);
const BUSY = 'This clip is being made. Change it once that finishes.';

/** PATCH /api/clips/:id/formats — Body: `{ targets: [{ platform, aspect? }] }`. */
export const setClipFormats = async (req: Request, res: Response): Promise<void> => {
  try {
    if (!isId(req.params.id)) { res.status(404).json({ success: false, message: 'Clip not found' }); return; }
    const targets = cleanTargets((req.body as { targets?: unknown }).targets);
    if (typeof targets === 'string') { res.status(400).json({ success: false, message: targets }); return; }
    const clip = await Clip.findOne({ _id: req.params.id, userId: req.user!.userId });
    if (!clip) { res.status(404).json({ success: false, message: 'Clip not found' }); return; }
    if (clip.status === 'rendering') { res.status(409).json({ success: false, message: BUSY }); return; }
    clip.targets = targets;
    await clip.save();
    res.json({ success: true, clip: present(clip) });
  } catch (error) {
    logger.error('PATCH /api/clips/:id/formats failed', { error: (error as Error).message });
    res.status(500).json({ success: false, message: 'Could not save the formats' });
  }
};

/**
 * POST /api/clips/:id/fit — Trim to fit: shorten the clip to the tightest
 * chosen platform, keeping its highest-scoring part (or its start when there
 * is no transcript). Saved like any other adjustment, so Reset undoes it.
 */
export const fitClipToFormats = async (req: Request, res: Response): Promise<void> => {
  try {
    if (!isId(req.params.id)) { res.status(404).json({ success: false, message: 'Clip not found' }); return; }
    const clip = await Clip.findOne({ _id: req.params.id, userId: req.user!.userId });
    if (!clip) { res.status(404).json({ success: false, message: 'Clip not found' }); return; }
    if (clip.status === 'rendering') { res.status(409).json({ success: false, message: BUSY }); return; }

    const recordingId = String(clip.recordingId);
    const [track, transcript] = await Promise.all([
      findClipSourceTrack(recordingId),
      Transcript.findOne({ recordingId }).select('words duration').lean<{ words?: ITranscriptWord[]; duration?: number }>(),
    ]);
    const takeSec = track?.duration || transcript?.duration || 0;
    const fit = fitClip(clip, transcript?.words ?? [], takeSec);
    if (fit.kept === 'all') { res.json({ success: true, kept: 'all', clip: present(clip) }); return; }

    const range = validateRange(fit.range.startSec, fit.range.endSec, takeSec, clipMaxSec(targetsOf(clip)));
    if (!range.ok) { res.status(400).json({ success: false, message: range.message }); return; }
    const same = range.startSec === clip.startSec && range.endSec === clip.endSec;
    clip.adjustedStartSec = same ? undefined : range.startSec;
    clip.adjustedEndSec = same ? undefined : range.endSec;
    await clip.save();
    res.json({ success: true, kept: fit.kept, maxSec: fit.maxSec, clip: present(clip) });
  } catch (error) {
    logger.error('POST /api/clips/:id/fit failed', { error: (error as Error).message });
    res.status(500).json({ success: false, message: 'Could not trim this clip' });
  }
};
