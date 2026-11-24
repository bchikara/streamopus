/**
 * Speed, reverse and freeze frames: how a clip's EDITED time maps to the SOURCE time it shows.
 * Every rule that turns edited time into source time (or back) goes through these functions, so
 * a clip played faster, slower, backwards or held still is placed the same way by the timeline,
 * the preview, captions, overlays, transitions and the export. Pure. The backend has an identical
 * twin (backend/src/utils/clipTime.ts); lib/edit/__checks__/speed.check.mjs and the backend's
 * utils/__checks__/clip-time.check.ts hold both to the same numbers.
 *
 * The model (research: docs/editor/EDITOR_GAPS_RESEARCH.md 2.3 and section 5 item 12; iMovie, CapCut,
 * Clipchamp, Descript, Premiere):
 * - `speed` (0.25-4, absent at 1): the clip plays its source stretch that many times faster, so it lasts
 *   (end - start) / speed in the edit. Voices keep their pitch (iMovie's Preserve Pitch, on by default;
 *   the preview uses the browser's pitch-preserving playback, the export ffmpeg atempo).
 * - `reverse`: the clip plays from its end back to its start, picture only. Its sound is left out (iMovie
 *   mutes reversed clips; reversed speech is noise), and so are its captions.
 * - A freeze frame is a clip of its own that holds one source moment `start` (with `end` equal to it)
 *   for `hold` seconds, silent (iMovie's Add Freeze Frame: default 3 s, adjustable, no sound). It covers no
 *   source time, so "what was removed" and every source-time rule stay as they were; what was on screen
 *   at that moment (layers, a punch-in) stays on screen while it holds.
 * A clip with none of these is stored exactly as before, so an untouched edit keeps its docHash.
 */

export const MIN_SPEED = 0.25;
export const MAX_SPEED = 4;
/** Freeze frames: 3 s when added (iMovie's default), 0.1 s to 60 s. */
export const FREEZE_DEFAULT_SEC = 3;
export const MIN_FREEZE_SEC = 0.1;
export const MAX_FREEZE_SEC = 60;
/** Two clips this close in the take play straight through (planTimeline.ts JOIN_SEC, playback.ts). */
export const JOIN_SEC = 0.002;
const EPS = 0.0005;

export interface ClipTiming { start: number; end: number; speed?: number; reverse?: boolean; hold?: number }

const round3 = (n: number) => Math.round(n * 1000) / 1000;

export const isFreeze = (c: ClipTiming): boolean => typeof c.hold === 'number';
/** Source seconds per edited second (1 for a freeze frame, which has no source stretch). */
export const speedOf = (c: ClipTiming): number => (isFreeze(c) || typeof c.speed !== 'number' || !(c.speed > 0) ? 1 : c.speed);
export const isReversed = (c: ClipTiming): boolean => !isFreeze(c) && c.reverse === true;
/** True when the clip does not play its source forwards at 1x. */
export const isTimed = (c: ClipTiming): boolean => isFreeze(c) || isReversed(c) || speedOf(c) !== 1;
/** Reversed clips and freeze frames are silent; everything else is heard (at its speed, pitch kept). */
export const hasSound = (c: ClipTiming): boolean => !isFreeze(c) && !isReversed(c);

/** How long the clip lasts in the edit, in seconds. */
export function editedLength(c: ClipTiming): number {
  if (isFreeze(c)) return Math.max(0, c.hold as number);
  return Math.max(0, c.end - c.start) / speedOf(c);
}

/** The SOURCE moment shown `offset` EDITED seconds into the clip (held inside the clip). */
export function sourceAt(c: ClipTiming, offset: number): number {
  if (isFreeze(c)) return c.start;
  const d = Math.min(c.end - c.start, Math.max(0, offset * speedOf(c)));
  return isReversed(c) ? c.end - d : c.start + d;
}

/** How many EDITED seconds into the clip a SOURCE moment is shown; null when the clip does not show it (a freeze frame shows no stretch). */
export function offsetAt(c: ClipTiming, source: number): number | null {
  if (isFreeze(c) || source < c.start - EPS || source > c.end + EPS) return null;
  const d = isReversed(c) ? c.end - source : source - c.start;
  return Math.min(editedLength(c), Math.max(0, d) / speedOf(c));
}

/** The source moment the clip starts on (its end when reversed). */
export const entryOf = (c: ClipTiming): number => sourceAt(c, 0);
/** The source moment the clip ends on (its start when reversed). */
export const exitOf = (c: ClipTiming): number => (isFreeze(c) || isReversed(c) ? c.start : c.end);

/**
 * Where inside the clip (EDITED seconds from its start) a SOURCE span [a, b) is seen, or null.
 * A freeze frame shows the whole hold when its moment is in the span.
 */
export function pieceOf(c: ClipTiming, a: number, b: number): { from: number; to: number } | null {
  if (isFreeze(c)) return c.start >= a - EPS && c.start < b - EPS ? { from: 0, to: editedLength(c) } : null;
  const lo = Math.max(a, c.start);
  const hi = Math.min(b, c.end);
  if (hi - lo <= EPS) return null;
  const s = speedOf(c);
  return isReversed(c) ? { from: (c.end - hi) / s, to: (c.end - lo) / s } : { from: (lo - c.start) / s, to: (hi - c.start) / s };
}

/** The SOURCE span shown between two EDITED offsets of the clip, in take order (start <= end). */
export function sourceSpan(c: ClipTiming, from: number, to: number): { start: number; end: number } {
  const a = sourceAt(c, from);
  const b = sourceAt(c, to);
  return { start: Math.min(a, b), end: Math.max(a, b) };
}

/** The part of a clip between two EDITED offsets, as a clip with the same timing (ids are the caller's business). */
export function partOf<T extends ClipTiming>(c: T, from: number, to: number): T {
  if (isFreeze(c)) return { ...c, hold: round3(Math.max(0, to - from)) };
  const s = sourceSpan(c, from, to);
  return { ...c, start: round3(s.start), end: round3(s.end) };
}

/** True when `b` carries straight on from `a` in the take: no jump in the source (speeds may differ; reverse and freeze always jump). */
export const continues = (a: ClipTiming, b: ClipTiming): boolean =>
  !isFreeze(a) && !isFreeze(b) && !isReversed(a) && !isReversed(b) && Math.abs(a.end - b.start) <= JOIN_SEC;

/** True when `b` continues `a` at the same speed: the two play as one stretch. */
export const sameRun = (a: ClipTiming, b: ClipTiming): boolean => continues(a, b) && speedOf(a) === speedOf(b);

/** A speed held to 0.25-4 and rounded to hundredths (1 when it is not a number). */
export const clampSpeed = (v: number): number => (Number.isFinite(v) ? Math.min(MAX_SPEED, Math.max(MIN_SPEED, Math.round(v * 100) / 100)) : 1);
export const clampFreeze = (v: number): number => (Number.isFinite(v) ? round3(Math.min(MAX_FREEZE_SEC, Math.max(MIN_FREEZE_SEC, v))) : FREEZE_DEFAULT_SEC);

/** "2x", "0.5x", "1.25x": how a speed is written on the timeline. */
export const speedLabel = (speed: number): string => `${Number(speed.toFixed(2))}x`;
