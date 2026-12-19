import { VIDEO_FPS } from './avFeatures';
import { clamp01, percentile, round3, runs, type AvEvent } from './avEvents';

/**
 * Picture detector for clip detection: bursts of movement, from the mean
 * change of a 64x36 grey picture sampled 5 times a second (utils/avFeatures
 * MotionCollector). Judged against the file's own usual movement, so a
 * talking head that nods is calm and the moment the person throws their arms
 * up, leans into the camera or stands up is not.
 *
 * On a person's own camera this is their gesture or lean-in (kind 'gesture');
 * on a wide picture (the studio's program file, an added file) it is the
 * whole frame (kind 'motion'). A one-frame jump that settles straight back is
 * a cut or a camera switch, not movement, and is ignored.
 *
 * Pure: series in, events out.
 */

/** Below this mean change (of 255) nothing visible moved. */
const MOTION_FLOOR = 1.5;
const OVER_MEDIAN = 2.5;
const OVER_MAD = 6;
/** A jump at least this big that falls back at once is a cut. */
const CUT_MIN = 25;
const MIN_SAMPLES = 2;

export function motionThreshold(motion: number[]): number {
  const med = percentile(motion, 0.5);
  const mad = percentile(motion.map((m) => Math.abs(m - med)), 0.5);
  return Math.max(MOTION_FLOOR, med * OVER_MEDIAN, med + OVER_MAD * mad);
}

/** The series with lone cut-sized jumps flattened to their neighbours. */
export function withoutCuts(motion: number[], threshold: number): number[] {
  return motion.map((m, i) => {
    if (m < CUT_MIN) return m;
    const before = i > 0 ? motion[i - 1] : 0;
    const after = i + 1 < motion.length ? motion[i + 1] : 0;
    return before < threshold && after < threshold ? Math.min(before, after) : m;
  });
}

export function detectMotion(motion: number[], kind: 'gesture' | 'motion', fps = VIDEO_FPS): AvEvent[] {
  if (motion.length < fps * 4) return [];
  const thr = motionThreshold(motion);
  const clean = withoutCuts(motion, thr);
  const over = clean.map((m) => m > thr);
  return runs(over, MIN_SAMPLES, 1).map(([a, b]) => {
    const peak = Math.max(...clean.slice(a, b + 1));
    return {
      kind,
      // Sample i is the change from frame i-1 to i.
      startSec: round3(Math.max(0, (a - 1) / fps)),
      endSec: round3((b + 1) / fps),
      strength: round3(clamp01(0.4 + (peak - thr) / (3 * thr))),
    };
  });
}
