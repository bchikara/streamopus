import type { IClipRender } from '../models/Clip';
import type { ITranscriptWord } from '../models/Transcript';
import {
  ASPECTS, DEFAULT_TARGETS, FOLLOW_ASPECTS, aspectsOf, isAspect, lengthLimit, trimToFit,
  type AspectId, type FitRange, type Target,
} from '../utils/platformFormats';
import { effectiveClip, type ClipRangeFields, type EffectiveClip } from './clipAdjustService';
import { scoreSpan } from './clipDetectionService';

/**
 * A clip's platform formats: which shapes it must be made in, which made
 * files are still current, and Trim to fit. No database or ffmpeg here
 * (checked by utils/__checks__/platform-formats.check.ts).
 *
 * Reference: Opus Clip and CapCut make one file per platform shape from the
 * same cut; a format added later is made on the next Keep, the others are kept.
 */

export interface ClipFormatFields extends ClipRangeFields {
  status: string;
  targets?: Target[] | null;
  renders?: IClipRender[] | null;
  s3Key?: string | null;
  url?: string | null;
  size?: number | null;
  aspectRatio?: string | null;
  rendererVersion?: string | null;
  rendered?: { startSec: number; endSec: number; cropBias: number } | null;
}

/** The person's targets, else the vertical default. */
export function targetsOf(clip: Pick<ClipFormatFields, 'targets'>): Target[] {
  return clip.targets?.length ? clip.targets.map((t) => ({ platform: t.platform, aspect: t.aspect })) : [...DEFAULT_TARGETS];
}

/** The shapes it is made in: an audiogram's own (9:16, 1:1, 16:9), else its platforms' shapes. */
export function aspectsFor(clip: Pick<ClipFormatFields, 'targets' | 'kind' | 'audiogram'>): AspectId[] {
  if (clip.kind === 'audiogram' && clip.audiogram?.formats?.length) return [...clip.audiogram.formats];
  return aspectsOf(targetsOf(clip));
}

/** The made files; a clip made before formats existed has one 9:16 file described by its old fields. */
export function rendersOf(clip: ClipFormatFields): IClipRender[] {
  if (clip.renders?.length) return clip.renders;
  if (!clip.s3Key) return [];
  const aspect: AspectId = isAspect(clip.aspectRatio) ? clip.aspectRatio : '9:16';
  // Made before the cut values were stored: treated as cut with the current ones, as it always was.
  const { startSec, endSec, cropBias } = clip.rendered ?? effectiveClip(clip);
  return [{
    aspect, s3Key: clip.s3Key, url: clip.url ?? '', size: clip.size ?? 0,
    width: ASPECTS[aspect].width, height: ASPECTS[aspect].height,
    startSec, endSec, cropBias, rendererVersion: clip.rendererVersion ?? '',
  }];
}

/**
 * True when this file was cut with the clip's current start, end, crop,
 * captions, extras, Follow the speaker and Auto-frame faces settings (wide 16:9 files never follow). A file made
 * before the setting existed counts as current until the person chooses one.
 */
export function renderMatches(r: Pick<IClipRender, 'startSec' | 'endSec' | 'cropBias' | 'aspect' | 'follow' | 'captions' | 'look' | 'extras' | 'autoFrame'>, cut: EffectiveClip): boolean {
  const same = r.startSec === cut.startSec && r.endSec === cut.endSec && r.cropBias === cut.cropBias
    && (r.captions ?? 'off') === cut.captions && (r.look ?? '') === cut.look && (r.extras ?? '') === cut.extrasKey;
  // An audiogram has no crop to follow: its picture is drawn, not cut.
  if (same && cut.look) return true;
  if (!same || !isAspect(r.aspect) || !FOLLOW_ASPECTS.includes(r.aspect)) return same;
  // Auto-frame faces: a file made before it existed was not auto-framed.
  if ((r.autoFrame ?? false) !== cut.autoFrame) return false;
  return r.follow === undefined ? !cut.followSet || !cut.follow : r.follow === cut.follow;
}

/** Each shape the clip needs, and whether its made file is current. */
export function formatState(clip: ClipFormatFields): Array<{ aspect: AspectId; made: boolean; upToDate: boolean }> {
  const cut = effectiveClip(clip);
  const made = clip.status === 'ready' ? rendersOf(clip) : [];
  return aspectsFor(clip).map((aspect) => {
    const r = made.find((m) => m.aspect === aspect);
    return { aspect, made: Boolean(r), upToDate: Boolean(r && renderMatches(r, cut)) };
  });
}

/**
 * False when a ready clip has a shape it needs that is missing or was cut
 * before the last change. Anything not ready is "up to date" (nothing to redo).
 */
export function renderUpToDate(clip: ClipFormatFields): boolean {
  if (clip.status !== 'ready') return true;
  return formatState(clip).every((f) => f.upToDate);
}

/** The made file of one shape, or the main one when no shape is asked for. */
export function renderFor(clip: ClipFormatFields, aspect?: AspectId): IClipRender | null {
  const all = rendersOf(clip);
  if (!aspect) return all.find((r) => r.s3Key === clip.s3Key) ?? all[0] ?? null;
  return all.find((r) => r.aspect === aspect) ?? null;
}

/** The file the old single-file fields describe: 9:16 when made, else the first. */
export function primaryRender(renders: readonly IClipRender[]): IClipRender | null {
  return renders.find((r) => r.aspect === '9:16') ?? renders[0] ?? null;
}

export interface FitResult { range: FitRange; kept: 'all' | 'start' | 'best'; maxSec: number | null }

/**
 * Trim to fit the tightest chosen platform: the highest-scoring part by the
 * detector's own rules when there is a transcript, else the start.
 */
export function fitClip(
  clip: ClipFormatFields & { markSec?: number | null },
  words: ITranscriptWord[],
  takeSec: number,
): FitResult {
  const cut = effectiveClip(clip);
  const range = { startSec: cut.startSec, endSec: cut.endSec };
  const limit = lengthLimit(targetsOf(clip));
  if (!limit) return { range, kept: 'all', maxSec: null };
  const marks = typeof clip.markSec === 'number' ? [clip.markSec] : [];
  const duration = takeSec > 0 ? takeSec : (words[words.length - 1]?.end ?? 0);
  const score = words.length ? (s: number, e: number) => scoreSpan(words, duration, s, e, marks, true) : undefined;
  const fit = trimToFit(range, limit.maxSec, words, score);
  return { range: { startSec: fit.startSec, endSec: fit.endSec }, kept: fit.kept, maxSec: limit.maxSec };
}
