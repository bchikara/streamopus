import { Request, Response } from 'express';
import { Clip } from '../models/Clip';
import { findClipSourceTrack } from '../services/clipSource';
import { effectiveClip } from '../services/clipAdjustService';
import { followPlanFor } from '../services/clipFollowPlan';
import { frameKeysFor, frameSamples } from '../services/clipAutoFrame/plan';
import { CLIP_LONG_MAX_SEC, FOLLOW_ASPECTS } from '../utils/platformFormats';
import type { FrameKey } from '../utils/autoFrame';
import { logger } from '../utils/logger';

/**
 * POST /api/clips/:id/auto-frame — the face-tracked crop path of a clip, for the review preview.
 * Body (optional): `{ startSec, endSec }`, the range shown in the review when it is ahead of the
 * saved one. Finds the faces of that stretch once (kept on the clip, so the render cuts the same
 * path) and answers the keys of every narrow shape, SOURCE seconds [t, crop x, crop y].
 * `found: false` when no face is seen: the clip then keeps Follow the speaker or its fixed crop.
 */

const isId = (v: unknown): v is string => typeof v === 'string' && /^[a-f0-9]{24}$/.test(v);
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** The range to look at: the one asked for when it is sane, else the clip's saved one. */
function rangeOf(body: { startSec?: unknown; endSec?: unknown }, saved: { startSec: number; endSec: number }): { startSec: number; endSec: number } {
  const { startSec, endSec } = body;
  if (isNum(startSec) && isNum(endSec) && startSec >= 0 && endSec > startSec && endSec - startSec <= CLIP_LONG_MAX_SEC) return { startSec, endSec };
  return saved;
}

export const getClipAutoFrame = async (req: Request, res: Response): Promise<void> => {
  try {
    if (!isId(req.params.id)) { res.status(404).json({ success: false, message: 'Clip not found' }); return; }
    const clip = await Clip.findOne({ _id: req.params.id, userId: req.user!.userId });
    if (!clip) { res.status(404).json({ success: false, message: 'Clip not found' }); return; }
    const track = await findClipSourceTrack(String(clip.recordingId));
    if (!track?.s3Key || !(track.width && track.height)) {
      res.json({ success: true, autoFrame: { found: false, engine: null, window: null, keys: {} } });
      return;
    }
    const range = rangeOf((req.body ?? {}) as { startSec?: unknown; endSec?: unknown }, effectiveClip(clip));
    const [found, plan] = await Promise.all([frameSamples(String(clip._id), clip.autoFrameCache, track, range), followPlanFor(track)]);
    const keys: Partial<Record<string, FrameKey[]>> = {};
    if (found) for (const aspect of FOLLOW_ASPECTS) keys[aspect] = frameKeysFor(found, aspect, track.width, track.height, plan.speakers ?? null);
    res.json({
      success: true,
      autoFrame: {
        found: Object.values(keys).some((k) => Boolean(k?.length)),
        engine: found?.engine ?? null,
        window: found ? { startSec: found.startSec, endSec: found.endSec } : null,
        keys,
      },
    });
  } catch (error) {
    logger.error('POST /api/clips/:id/auto-frame failed', { error: (error as Error).message });
    res.status(500).json({ success: false, message: 'Could not look for faces in this clip' });
  }
};
