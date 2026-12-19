import { isFreeze, isReversed, speedOf, type ClipTiming } from '../../utils/clipTime';

/**
 * How a stretch of the export plan plays its source (a clip's speed, reverse or freeze frame,
 * utils/clipTime.ts), carried by cuts, segments, chunk pieces and transition sides. Pure.
 *
 * `srcStart` is always the source moment shown on the stretch's FIRST frame; frame k shows
 * `srcStart + rate * k / FPS` where the rate is the speed, negative when reversed and 0 for a freeze
 * frame. A plain stretch (1x forwards) carries none of these keys, so plans of edits without speed
 * changes are exactly what they were.
 */

const FPS = 30;

export interface Timing {
  /** Source seconds per edited second, absent at 1. */ speed?: number;
  /** Plays backwards from `srcStart` (picture only). */ reverse?: boolean;
  /** Holds the frame at `srcStart` (a freeze frame, picture only). */ still?: boolean;
}

/** Source seconds per edited second, signed: negative backwards, 0 held still. */
export const rateOf = (t: Timing): number => (t.still ? 0 : (t.reverse ? -1 : 1) * (t.speed ?? 1));

/** The source moment `k` frames into a stretch that starts on `srcStart`, on a grid of `fps` frames a second. */
export const srcAtFrame = (t: Timing & { srcStart: number }, k: number, fps: number = FPS): number => t.srcStart + (rateOf(t) * k) / fps;

export const isPlain = (t: Timing): boolean => rateOf(t) === 1;
/** Picture only: reversed stretches and freeze frames are silent. */
export const isSilent = (t: Timing): boolean => t.still === true || t.reverse === true;
export const sameTiming = (a: Timing, b: Timing): boolean => rateOf(a) === rateOf(b) && Boolean(a.still) === Boolean(b.still);

/** Only the keys in use (none for a plain stretch). */
export function timingKeys(t: Timing): Timing {
  return { ...(t.still ? { still: true } : {}), ...(!t.still && t.reverse ? { reverse: true } : {}), ...(!t.still && t.speed !== undefined && t.speed !== 1 ? { speed: t.speed } : {}) };
}

export function timingOfClip(c: ClipTiming): Timing {
  return timingKeys({ still: isFreeze(c), reverse: isReversed(c), speed: speedOf(c) });
}

/** The lowest and highest source moments a stretch of `frames` frames shows. */
export function srcBounds(t: Timing & { srcStart: number }, frames: number, fps: number = FPS): { lo: number; hi: number } {
  const a = t.srcStart;
  const b = srcAtFrame(t, Math.max(0, frames - 1), fps);
  return { lo: Math.min(a, b), hi: Math.max(a, b) };
}

/**
 * ffmpeg atempo stages for a speed: each stage may only change the tempo by 0.5x to 2x, so 0.25x and 4x are
 * two stages. atempo keeps the pitch (WSOLA), which is what keeps a voice sounding like itself.
 */
export function atempoChain(speed: number): string[] {
  const out: string[] = [];
  let rest = speed;
  while (rest > 2 + 1e-9) { out.push('atempo=2'); rest /= 2; }
  while (rest < 0.5 - 1e-9) { out.push('atempo=0.5'); rest /= 0.5; }
  if (Math.abs(rest - 1) > 1e-9) out.push(`atempo=${Number(rest.toFixed(6))}`);
  return out;
}
