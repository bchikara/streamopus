/**
 * Pure rules for adjusting a clip in the review sheet: moving the start and
 * end by a word, a sentence or a fine step, and where the crop frame sits.
 * Mirrors backend/src/services/clipAdjustService.ts (the server is the judge;
 * this keeps the sheet from offering a move the server would refuse).
 * Checked by lib/clips/__checks__/adjust.check.mjs.
 */

export interface Word { start: number; end: number; text: string; speaker?: string }
export interface Range { startSec: number; endSec: number }
export interface Limits { minSec: number; maxSec: number; /** Length of the take; 0 when unknown. */ takeSec: number }
export type Edge = 'start' | 'end';

/** The fine step: about three frames, small enough to shave a breath. */
export const FINE_STEP_SEC = 0.1;
const EPS = 0.005;
const round3 = (n: number) => Math.round(n * 1000) / 1000;
const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));
const ENDS_SENTENCE = /[.!?]["')\]]*$/;

export const lengthOf = (r: Range) => round3(r.endSec - r.startSec);

/** Why a range cannot be used, in the words shown to the person; null when fine. */
export function rangeProblem(r: Range, limits: Limits): string | null {
  const len = lengthOf(r);
  if (r.startSec < 0) return 'The clip cannot start before the recording does.';
  if (len < limits.minSec - EPS) return `A clip must be at least ${limits.minSec} seconds.`;
  if (len > limits.maxSec + EPS) return `A clip can be at most ${Math.round(limits.maxSec / 60)} minutes.`;
  if (limits.takeSec > 0 && r.endSec > limits.takeSec + EPS) return 'The clip cannot end after the recording does.';
  return null;
}

const moved = (r: Range, edge: Edge, to: number): Range =>
  (edge === 'start' ? { startSec: round3(to), endSec: r.endSec } : { startSec: r.startSec, endSec: round3(to) });

/**
 * One word earlier (-1) or later (+1). The start lands on a word's start and
 * the end on a word's end, so a clip never begins or stops inside a word.
 * Null when there is no word that way or the limits forbid it.
 */
export function nudgeWord(words: ReadonlyArray<Word>, r: Range, edge: Edge, dir: -1 | 1, limits: Limits): Range | null {
  const from = edge === 'start' ? r.startSec : r.endSec;
  const edges = words.map((w) => (edge === 'start' ? w.start : w.end));
  const to = dir < 0
    ? edges.filter((t) => t < from - EPS).reduce<number | null>((best, t) => (best === null || t > best ? t : best), null)
    : edges.filter((t) => t > from + EPS).reduce<number | null>((best, t) => (best === null || t < best ? t : best), null);
  if (to === null) return null;
  const next = moved(r, edge, to);
  return rangeProblem(next, limits) ? null : next;
}

/** A tenth of a second earlier or later, held inside the limits. Null when it cannot move. */
export function nudgeFine(r: Range, edge: Edge, dir: -1 | 1, limits: Limits): Range | null {
  const take = limits.takeSec > 0 ? limits.takeSec : Number.POSITIVE_INFINITY;
  const to = edge === 'start'
    ? clamp(r.startSec + dir * FINE_STEP_SEC, Math.max(0, r.endSec - limits.maxSec), r.endSec - limits.minSec)
    : clamp(r.endSec + dir * FINE_STEP_SEC, r.startSec + limits.minSec, Math.min(take, r.startSec + limits.maxSec));
  const next = moved(r, edge, to);
  return Math.abs((edge === 'start' ? next.startSec : next.endSec) - (edge === 'start' ? r.startSec : r.endSec)) < EPS ? null : next;
}

/**
 * Whole thoughts: the start goes back to where its sentence begins, the end
 * goes forward to where its sentence finishes. Pressed again, it takes in the
 * next sentence. Null when there is none or the limits forbid it.
 */
export function toSentence(words: ReadonlyArray<Word>, r: Range, edge: Edge, limits: Limits): Range | null {
  let to: number | null = null;
  if (edge === 'end') {
    const hit = words.find((w) => w.end > r.endSec + EPS && ENDS_SENTENCE.test(w.text));
    to = hit ? hit.end : null;
  } else {
    for (let i = words.length - 1; i >= 0; i--) {
      if (words[i].start >= r.startSec - EPS) continue;
      if (i === 0 || ENDS_SENTENCE.test(words[i - 1].text)) { to = words[i].start; break; }
    }
  }
  if (to === null) return null;
  const next = moved(r, edge, to);
  return rangeProblem(next, limits) ? null : next;
}

/** The nearest word edge within `toleranceSec`, else the time itself (a pause has no word to snap to). */
export function snapToWord(words: ReadonlyArray<Word>, timeSec: number, edge: Edge, toleranceSec = 0.4): number {
  let best = timeSec;
  let gap = toleranceSec;
  for (const w of words) {
    const at = edge === 'start' ? w.start : w.end;
    const d = Math.abs(at - timeSec);
    if (d <= gap) { best = at; gap = d; }
  }
  return round3(best);
}

/** Set an edge at a time (the playhead, or a clicked word), snapped to a word. Null when the limits forbid it. */
export function setEdgeAt(words: ReadonlyArray<Word>, r: Range, edge: Edge, timeSec: number, limits: Limits): Range | null {
  const next = moved(r, edge, snapToWord(words, timeSec, edge));
  if (rangeProblem(next, limits)) return null;
  return next.startSec === r.startSec && next.endSec === r.endSec ? null : next;
}

/** Where a word sits against the clip: said before it, inside it, or after it. */
export function wordPlace(w: Word, r: Range): 'before' | 'in' | 'after' {
  if (w.start < r.startSec - EPS) return 'before';
  return w.start < r.endSec - EPS ? 'in' : 'after';
}

/** The words shown in the sheet: the clip plus a few seconds either side to extend into. */
export function wordsAround(words: ReadonlyArray<Word>, r: Range, contextSec = 8): Word[] {
  return words.filter((w) => w.end > r.startSec - contextSec && w.start < r.endSec + contextSec);
}

/** Index of the word being said at `timeSec`, or -1. */
export function wordAt(words: ReadonlyArray<Word>, timeSec: number): number {
  return words.findIndex((w) => timeSec >= w.start - 0.02 && timeSec < w.end - 0.02);
}

export interface CropFrame { left: number; width: number; top: number; height: number }

/**
 * The crop frame as fractions (0..1) of the source picture. The same sums as
 * the ffmpeg filter (crop = min(iw, ih*a) wide, x = (iw - cropW) * position),
 * so the frame drawn over the preview is the picture that gets cut.
 */
export function cropFrame(srcW: number, srcH: number, position: number, aspectW = 9, aspectH = 16): CropFrame {
  if (!(srcW > 0) || !(srcH > 0)) return { left: 0, width: 1, top: 0, height: 1 };
  const w = Math.min(srcW, (srcH * aspectW) / aspectH);
  const h = Math.min(srcH, (srcW * aspectH) / aspectW);
  return { left: ((srcW - w) * clamp(position, 0, 1)) / srcW, width: w / srcW, top: (srcH - h) / 2 / srcH, height: h / srcH };
}

/** True when the source is wider than the output, so the crop can move sideways. */
export function canMoveCrop(srcW: number, srcH: number, aspectW = 9, aspectH = 16): boolean {
  return srcW > 0 && srcH > 0 && srcW / srcH > aspectW / aspectH + 0.001;
}

/** Crop position that centres the frame under the pointer (`xFrac` across the picture, 0..1). */
export function positionFromPointer(xFrac: number, frameWidthFrac: number): number {
  const slack = 1 - frameWidthFrac;
  if (slack <= 0) return 0.5;
  return round3(clamp((xFrac - frameWidthFrac / 2) / slack, 0, 1));
}

/** 1:05.3, for a start or end. */
export function stamp(sec: number): string {
  const s = Math.max(0, sec);
  const whole = Math.floor(s);
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}.${Math.floor((s - whole) * 10 + 1e-6)}`;
}

/** 29.4 sec, or 1 min 12 sec. */
export function lengthLabel(sec: number): string {
  if (sec < 60) return `${(Math.round(sec * 10) / 10).toFixed(1)} sec`;
  const whole = Math.round(sec);
  return `${Math.floor(whole / 60)} min ${whole % 60} sec`;
}
