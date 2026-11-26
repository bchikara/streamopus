import type { ITranscriptWord } from '../models/Transcript';
import { CLIP_LONG_MAX_SEC, lengthWords } from '../utils/platformFormats';
import { captionPreset, type ClipCaptionChoice } from '../utils/clipCaptions';
import { audiogramLook, type AudiogramStyle } from '../utils/audiogram';
import { activeExtras, extrasKey, sanitizeExtras, type ClipExtras } from '../utils/clipExtras';

/**
 * Pure rules for adjusting a clip before it is rendered: which range and crop
 * a clip really uses, whether a requested range is allowed, where a time snaps
 * to in the transcript, and where the crop window lands in the source frame.
 *
 * No database or ffmpeg in here, so the rules can be checked on their own
 * (`__checks__/clip-adjust.check.ts`). The frontend mirrors the snapping and
 * crop maths in `frontend/lib/clips/adjust.ts`; the server stays the judge.
 *
 * Reference: Opus Clip and Descript both extend or trim a clip by transcript
 * text and keep a timeline for finer moves; Riverside and CapCut add a frame
 * you drag for the crop. We follow that: word steps first, a fine step second.
 */

/** Shortest clip a person may make. Below this there is no complete thought. */
export const CLIP_MIN_SEC = 3;
/** Longest clip at all (10 min); the targets may set less (utils/platformFormats clipMaxSec). */
export const CLIP_MAX_SEC = CLIP_LONG_MAX_SEC;
/** Slack for a range that ends a few frames past the measured length of a take. */
const END_TOLERANCE_SEC = 0.25;
/** How much transcript to send either side of the clip for extending it. */
export const CONTEXT_SEC = 45;

export const DEFAULT_CROP_BIAS = 0.5;
/** The default shape (no platforms chosen); utils/platformFormats has the others. */
export const OUTPUT_ASPECT = { w: 9, h: 16, label: '9:16' } as const;

export interface ClipRangeFields {
  startSec: number;
  endSec: number;
  adjustedStartSec?: number | null;
  adjustedEndSec?: number | null;
  cropBias?: number | null;
  /** Follow the speaker; absent means the default (on where it can be done). */
  follow?: boolean | null;
  /** Auto-frame faces; absent: off. */
  autoFrame?: boolean | null;
  /** Animated captions preset; absent: off. */
  captionStyle?: string | null;
  /** 'audiogram' for a waveform clip (utils/audiogram); absent: video. */
  kind?: string | null;
  audiogram?: AudiogramStyle | null;
  /** Hook, end card, zoom and music (utils/clipExtras); absent: none. */
  extras?: unknown;
}

export interface EffectiveClip {
  startSec: number;
  endSec: number;
  cropBias: number;
  /** True when the person moved the start or end away from the suggestion. */
  adjusted: boolean;
  /** Follow the speaker is wanted (on unless the person turned it off). */
  follow: boolean;
  /** The person chose it themselves, rather than the default. */
  followSet: boolean;
  /** Auto-frame faces is wanted (off unless the person turned it on). */
  autoFrame: boolean;
  /** The caption style burned into every shape, or 'off'. */
  captions: ClipCaptionChoice;
  /** An audiogram's look (utils/audiogram audiogramLook); '' for a video clip. */
  look: string;
  /** The extras that change the made file (a video clip only); empty when none. */
  extras: ClipExtras;
  /** utils/clipExtras extrasKey of `extras`: '' when none. */
  extrasKey: string;
}

/** A video clip's stored extras, cleaned, keeping only what changes the file. */
function extrasOf(clip: ClipRangeFields): ClipExtras {
  if (clip.kind === 'audiogram') return {};
  const checked = sanitizeExtras(clip.extras);
  return checked.ok ? activeExtras(checked.extras) : {};
}

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const round3 = (n: number): number => Math.round(n * 1000) / 1000;
const clamp01 = (n: number): number => Math.min(1, Math.max(0, n));

/** The range and crop a render must use: the person's values, else the suggestion. */
export function effectiveClip(clip: ClipRangeFields): EffectiveClip {
  const startSec = isNum(clip.adjustedStartSec) ? clip.adjustedStartSec : clip.startSec;
  const endSec = isNum(clip.adjustedEndSec) ? clip.adjustedEndSec : clip.endSec;
  return {
    startSec,
    endSec,
    cropBias: isNum(clip.cropBias) ? clamp01(clip.cropBias) : DEFAULT_CROP_BIAS,
    adjusted: startSec !== clip.startSec || endSec !== clip.endSec,
    follow: clip.follow !== false,
    followSet: typeof clip.follow === 'boolean',
    autoFrame: clip.autoFrame === true,
    captions: captionPreset(clip.captionStyle)?.id ?? 'off',
    look: clip.kind === 'audiogram' && clip.audiogram ? audiogramLook(clip.audiogram) : '',
    extras: extrasOf(clip),
    extrasKey: extrasKey(extrasOf(clip)),
  };
}

export type RangeCheck =
  | { ok: true; startSec: number; endSec: number }
  | { ok: false; message: string };

/**
 * Checks a requested range against the take and the length limits (`maxSec`:
 * the clip's targets allow, utils/platformFormats clipMaxSec).
 *
 * Refuses rather than clamps: a range the person did not choose must never be
 * rendered as if they had. `takeDurationSec` of 0 means the length is unknown
 * (an old upload), and then only the limits are checked; the renderer still
 * refuses a cut that lands past the end of the file.
 */
export function validateRange(startSec: unknown, endSec: unknown, takeDurationSec: number, maxSec: number = CLIP_MAX_SEC): RangeCheck {
  if (!isNum(startSec) || !isNum(endSec)) return { ok: false, message: 'Start and end must be numbers.' };
  const start = round3(startSec);
  const end = round3(endSec);
  if (start < 0) return { ok: false, message: 'The clip cannot start before the recording does.' };
  if (end <= start) return { ok: false, message: 'The end must be after the start.' };
  const length = round3(end - start);
  if (length < CLIP_MIN_SEC) return { ok: false, message: `A clip must be at least ${CLIP_MIN_SEC} seconds.` };
  if (length > maxSec) return { ok: false, message: `A clip can be at most ${lengthWords(maxSec)} for these platforms.` };
  if (takeDurationSec > 0 && end > takeDurationSec + END_TOLERANCE_SEC) {
    return { ok: false, message: 'The clip cannot end after the recording does.' };
  }
  return { ok: true, startSec: start, endSec: takeDurationSec > 0 ? Math.min(end, round3(takeDurationSec)) : end };
}

export type BiasCheck = { ok: true; cropBias: number } | { ok: false; message: string };

/** Crop position: 0 is flush left, 0.5 the centre, 1 flush right. */
export function validateCropBias(value: unknown): BiasCheck {
  if (!isNum(value) || value < 0 || value > 1) {
    return { ok: false, message: 'cropBias must be a number between 0 and 1' };
  }
  return { ok: true, cropBias: round3(value) };
}

/**
 * The nearest word edge to `timeSec`: a word's start when moving the clip's
 * start, a word's end when moving its end. Returns the time unchanged when no
 * word edge lies within `toleranceSec` (silence, or a transcript with no
 * timings there), so a fine nudge in a pause is not yanked to a far word.
 */
export function snapToWord(
  words: ReadonlyArray<Pick<ITranscriptWord, 'start' | 'end'>>,
  timeSec: number,
  edge: 'start' | 'end',
  toleranceSec = 0.4,
): number {
  let best = timeSec;
  let bestGap = toleranceSec;
  for (const w of words) {
    const at = edge === 'start' ? w.start : w.end;
    const gap = Math.abs(at - timeSec);
    if (gap <= bestGap) { best = at; bestGap = gap; }
  }
  return best;
}

/** Words that overlap [fromSec, toSec], in order. */
export function wordsBetween<W extends Pick<ITranscriptWord, 'start' | 'end'>>(
  words: ReadonlyArray<W>, fromSec: number, toSec: number,
): W[] {
  return words.filter((w) => w.end > fromSec && w.start < toSec);
}

/** What is said inside a range: every word that starts inside it. */
export function textBetween(
  words: ReadonlyArray<Pick<ITranscriptWord, 'start' | 'text'>>, startSec: number, endSec: number,
): string {
  return words.filter((w) => w.start >= startSec - 0.001 && w.start < endSec).map((w) => w.text).join(' ');
}

export interface CropWindow { x: number; y: number; w: number; h: number }

/**
 * Where the crop sits in the source frame, in source pixels. The same sums as
 * the ffmpeg filter in clipRenderService.buildCropFilter, so the frame drawn
 * over the preview is the frame that gets cut.
 */
export function cropWindow(
  srcW: number, srcH: number, cropBias: number, aspectW: number = OUTPUT_ASPECT.w, aspectH: number = OUTPUT_ASPECT.h,
): CropWindow {
  const w = Math.min(srcW, (srcH * aspectW) / aspectH);
  const h = Math.min(srcH, (srcW * aspectH) / aspectW);
  return { x: (srcW - w) * clamp01(cropBias), y: (srcH - h) / 2, w, h };
}

/** True when the source is wider than the output, so the crop can move sideways. */
export function canMoveCrop(srcW: number, srcH: number, aspectW: number = OUTPUT_ASPECT.w, aspectH: number = OUTPUT_ASPECT.h): boolean {
  return srcW > 0 && srcH > 0 && srcW / srcH > aspectW / aspectH + 0.001;
}
