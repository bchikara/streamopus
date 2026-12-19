import mongoose from 'mongoose';
import { Clip, type IAutoFrameCache } from '../../models/Clip';
import type { StoredSample } from '../../models/FootageJob';
import { autoFrameKeys, clipFrameKeys, frameWindow, type FrameKey, type Speakers } from '../../utils/autoFrame';
import type { SubjectSample } from '../../utils/keepInFrame';
import { ASPECTS, FOLLOW_ASPECTS, type AspectId } from '../../utils/platformFormats';
import { logger } from '../../utils/logger';
import { inputLink } from '../export/storage';
import { storedSubject } from '../footage/store';
import { sampleWindow, type FrameEngine } from './sampler';

/**
 * Auto-frame faces for one clip: the face samples of its stretch of the source, kept on the clip
 * (`autoFrameCache`) so the review preview and the render read the same numbers, and the crop keys
 * of each narrow shape from them (utils/autoFrame). Samples come from, in order: the take's stored
 * Keep-in-frame samples (YuNet, made in the editor), YuNet on the stretch, the skin fallback.
 */

export const AUTO_FRAME_ENGINE = 'auto-frame-1';
/** Seconds sampled either side of the clip, so a small trim does not need a new look. */
const PAD_SEC = 2;

export interface FrameTrack { _id: unknown; recordingId: unknown; s3Key?: string; duration?: number; width?: number; height?: number }
export interface FrameSamples { engine: FrameEngine; startSec: number; endSec: number; samples: SubjectSample[] }

const toSample = ([t, faces, m]: StoredSample): SubjectSample => ({ t, faces, ...(m ? { motion: m } : {}) });

/** The cache, when it was made from this file by this engine and covers the stretch. */
export function cacheCovers(cache: IAutoFrameCache | null | undefined, sourceKey: string, startSec: number, endSec: number): boolean {
  return Boolean(cache && cache.version === AUTO_FRAME_ENGINE && cache.sourceKey === sourceKey && cache.startSec <= startSec + 1e-3 && cache.endSec >= endSec - 1e-3 && cache.samples?.length);
}

async function storedSlice(track: FrameTrack, from: number, to: number): Promise<StoredSample[] | null> {
  if (!track.s3Key) return null;
  const stored = await storedSubject({
    _id: track._id as mongoose.Types.ObjectId, recordingId: track.recordingId as mongoose.Types.ObjectId, s3Key: track.s3Key, duration: track.duration,
  });
  const inside = stored?.samples.filter((s) => s[0] >= from && s[0] <= to) ?? [];
  return inside.some((s) => s[1].length > 0) ? inside : null;
}

/**
 * The samples for [startSec, endSec] of the clip's source: the cache when it covers it, else a new
 * look (from `localPath` when the source is already on disk, else a signed link) stored on the clip.
 */
export async function frameSamples(
  clipId: string, cache: IAutoFrameCache | null | undefined, track: FrameTrack, range: { startSec: number; endSec: number },
  opts: { localPath?: string; size?: { w: number; h: number } } = {},
): Promise<FrameSamples | null> {
  if (!track.s3Key) return null;
  if (cache && cacheCovers(cache, track.s3Key, range.startSec, range.endSec)) {
    return { engine: cache.engine as FrameEngine, startSec: cache.startSec, endSec: cache.endSec, samples: cache.samples.map(toSample) };
  }
  const from = Math.max(0, range.startSec - PAD_SEC);
  const to = track.duration && track.duration > 0 ? Math.min(track.duration, range.endSec + PAD_SEC) : range.endSec + PAD_SEC;
  const stored = await storedSlice(track, from, to);
  const made = stored
    ? { engine: 'stored-faces' as FrameEngine, samples: stored }
    : await sampleWindow({ input: opts.localPath ?? await inputLink(track.s3Key), startSec: from, endSec: to, width: opts.size?.w ?? track.width ?? 0, height: opts.size?.h ?? track.height ?? 0 });
  const next: IAutoFrameCache = { version: AUTO_FRAME_ENGINE, sourceKey: track.s3Key, engine: made.engine, startSec: from, endSec: to, samples: made.samples };
  await Clip.updateOne({ _id: clipId }, { $set: { autoFrameCache: next } }).catch((error: Error) => logger.warn('Auto-frame samples not stored', { clipId, error: error.message }));
  logger.info('Auto-frame samples made', { clipId, engine: made.engine, samples: made.samples.length, withFaces: made.samples.filter((s) => s[1].length).length });
  return { engine: made.engine, startSec: from, endSec: to, samples: made.samples.map(toSample) };
}

/** The keys of one shape over the sampled stretch, SOURCE seconds; empty for a wide shape or when nobody is seen. */
export function frameKeysFor(found: FrameSamples, aspect: AspectId, srcW: number, srcH: number, speakers: Speakers | null): FrameKey[] {
  // No face anywhere in the stretch: the clip keeps its fixed crop or Follow the speaker.
  if (!FOLLOW_ASPECTS.includes(aspect) || !found.samples.some((s) => s.faces.length > 0)) return [];
  return autoFrameKeys(found.samples, frameWindow(srcW, srcH, ASPECTS[aspect].w, ASPECTS[aspect].h), speakers);
}

/** The keys of one shape for the cut, CLIP seconds; empty when there is nothing to frame. */
export function clipFrameKeysFor(found: FrameSamples, aspect: AspectId, size: { w: number; h: number }, speakers: Speakers | null, cut: { startSec: number; endSec: number }): FrameKey[] {
  return clipFrameKeys(frameKeysFor(found, aspect, size.w, size.h, speakers), cut.startSec, cut.endSec);
}
