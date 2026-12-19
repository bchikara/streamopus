/**
 * Frame rates for take assembly. A take recorded at 60 fps must come out of
 * the stitcher at 60 fps: the re-encode path (segments that differ, or holes
 * filled with black) used to force 30. Pure, so the rules are checked on
 * their own (services/__checks__/take-stitch-4k60.check.mjs).
 *
 * Browser WebM is variable frame rate; ffprobe's r_frame_rate can read as a
 * timebase ("1000/1") rather than a rate. Anything outside 1..120 is not a
 * rate; a value within 3% of a standard rate is that rate (59.94 stays 60).
 */

const STANDARD = [24, 25, 30, 50, 60];
/** The stitcher's output never goes above this (what the recorder offers). */
export const MAX_OUTPUT_FPS = 60;
export const DEFAULT_FPS = 30;

export function parseRate(raw: string | undefined | null): number | undefined {
  if (!raw) return undefined;
  const [n, d] = raw.split('/').map(Number);
  const v = d ? n / d : n;
  if (!Number.isFinite(v) || v <= 1 || v > 120) return undefined;
  const near = STANDARD.find((s) => Math.abs(v - s) / s <= 0.03);
  return near ?? Math.round(v * 100) / 100;
}

/** The segment's rate from ffprobe's two readings: the average first (what actually played), then the stream's base rate. */
export function streamFps(s: { avg_frame_rate?: string; r_frame_rate?: string }): number | undefined {
  return parseRate(s.avg_frame_rate) ?? parseRate(s.r_frame_rate);
}

/** From a frame count over a duration (the fallback when the header has no usable rate). */
export function countedFps(frames: number, durationSec: number): number | undefined {
  if (!(frames > 0) || !(durationSec > 0)) return undefined;
  return parseRate(String(frames / durationSec));
}

/**
 * The take's output rate: the fastest segment's (a take stepped down from 60
 * to 30 mid-way keeps its 60 fps part smooth; the 30 fps part repeats each
 * frame), never above 60, 30 when nothing says.
 */
export function outputFps(rates: ReadonlyArray<number | undefined>): number {
  const known = rates.filter((r): r is number => typeof r === 'number' && r > 0);
  if (!known.length) return DEFAULT_FPS;
  return Math.min(MAX_OUTPUT_FPS, Math.max(...known));
}
