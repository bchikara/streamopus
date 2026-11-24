/**
 * Shot (scene cut) detection and a measure of how much the picture changes,
 * from small grey frames (ANALYSE_W x ANALYSE_H, one byte a pixel) decoded by
 * ffmpeg (services/trackShots.ts). Pure, so it can be checked on generated
 * frames and on generated footage (utils/__checks__/shot-detect.check.ts).
 *
 * How a cut is told apart from movement (the top complaint about automatic
 * scene detection in Premiere and Resolve is false cuts on camera moves and
 * flashes):
 * - Every frame gets a score: the mean difference of its pixels from the
 *   frame before (0..255).
 * - A cut is a frame whose score is ADAPTIVE_RATIO times the average of the
 *   frames around it (PySceneDetect's AdaptiveDetector: ratio 3, window 2;
 *   its benchmark's best hard-cut F1 is ratio 3.5, window 3, 0.6 s minimum
 *   shot). A pan or a zoom changes every frame by a similar amount, so its
 *   ratio stays near 1; a fade spreads its change over many frames the same
 *   way. Fades are deliberately NOT cuts: splitting inside a dissolve leaves
 *   half a dissolve on each side.
 * - The score must also be at least MIN_SCORE, so a jump in sensor noise on
 *   a still shot is not a cut.
 * - A flash (one bright frame, then the same picture again) is not a cut:
 *   the frame after it is compared with the frame before it, and when those
 *   two still look alike nothing changed.
 * - Two cuts closer than MIN_SHOT_SEC keep the stronger one.
 */

export const ANALYSE_W = 64;
export const ANALYSE_H = 36;
export const FRAME_BYTES = ANALYSE_W * ANALYSE_H;
/** Activity values per second (one byte each) kept for the boring finder. */
export const ACTIVITY_PER_SEC = 4;
/** Activity bytes are the picture's change over a slot (mean pixel difference, 0..255) times this, so 0.125 steps. */
export const ACTIVITY_SCALE = 8;

export const ADAPTIVE_RATIO = 3.5;
export const WINDOW = 3;
export const MIN_SCORE = 12;
export const MIN_SHOT_SEC = 0.6;
/** A flash: the frame after is at most this share as different from the frame before as the cut frame was. */
const FLASH_SHARE = 0.4;

/** Mean absolute difference of two frames, 0..255. */
export function frameDiff(a: Uint8Array, b: Uint8Array): number {
  let sum = 0;
  for (let i = 0; i < FRAME_BYTES; i++) sum += Math.abs(a[i] - b[i]);
  return sum / FRAME_BYTES;
}

/**
 * Takes the decoded stream in whatever chunks it arrives and keeps two
 * numbers a frame: its difference from the frame before (`diff`) and from
 * the frame two before (`skip`, for flashes). Three frames are held at once.
 * `change` is how different the picture is from a quarter second earlier,
 * one value per ACTIVITY_PER_SEC slot: a slow pan moves a fraction of a
 * pixel between two analysis frames (lost in rounding), but several pixels
 * in a quarter second.
 */
export class FrameScorer {
  readonly diff: number[] = [];
  readonly skip: number[] = [];
  readonly change: number[] = [];
  private frames: Uint8Array[] = [];
  private pending = Buffer.alloc(0);
  private snap: Uint8Array | null = null;
  private slice = 0;
  private readonly step: number;

  constructor(fps: number) { this.step = Math.max(1, Math.round(fps / ACTIVITY_PER_SEC)); }

  push(chunk: Buffer): void {
    let buf = this.pending.length ? Buffer.concat([this.pending, chunk]) : chunk;
    let at = 0;
    while (buf.length - at >= FRAME_BYTES) {
      this.add(new Uint8Array(buf.subarray(at, at + FRAME_BYTES)));
      at += FRAME_BYTES;
    }
    buf = buf.subarray(at);
    this.pending = Buffer.from(buf);
  }

  add(frame: Uint8Array): void {
    const [p2, p1] = [this.frames[this.frames.length - 2], this.frames[this.frames.length - 1]];
    this.diff.push(p1 ? frameDiff(frame, p1) : 0);
    this.skip.push(p2 ? frameDiff(frame, p2) : 0);
    this.frames = [p1, frame].filter(Boolean) as Uint8Array[];
    if ((this.diff.length - 1) % this.step === 0) {
      // Grain changes every pixel between ANY two frames by about the same amount; movement grows
      // with the time between them. What a quarter second adds over one frame's change is movement.
      if (this.snap) this.change.push(Math.max(0, frameDiff(frame, this.snap) - this.slice / this.step));
      this.snap = frame;
      this.slice = 0;
    } else this.slice += this.diff[this.diff.length - 1];
  }

  get count(): number { return this.diff.length; }
}

/** Frames (index of the first frame of the new shot) where a shot starts. */
export function findCutFrames(diff: ReadonlyArray<number>, skip: ReadonlyArray<number>, fps: number): number[] {
  const n = diff.length;
  const found: Array<{ i: number; score: number }> = [];
  for (let i = 1; i < n; i++) {
    const s = diff[i];
    if (s < MIN_SCORE) continue;
    let sum = 0;
    let k = 0;
    for (let j = Math.max(1, i - WINDOW); j <= Math.min(n - 1, i + WINDOW); j++) if (j !== i) { sum += diff[j]; k++; }
    const around = k ? sum / k : 0;
    if (s < ADAPTIVE_RATIO * Math.max(around, 0.5)) continue;
    // A flash puts the old picture back: frame i+1 looks like frame i-1 (i is the flash),
    // or frame i looks like frame i-2 (i is the return from it).
    if ((i + 1 < n && skip[i + 1] < s * FLASH_SHARE) || (i >= 2 && skip[i] < s * FLASH_SHARE)) continue;
    found.push({ i, score: s });
  }
  const minGap = Math.max(1, Math.round(MIN_SHOT_SEC * fps));
  const kept: Array<{ i: number; score: number }> = [];
  for (const c of [...found].sort((a, b) => b.score - a.score)) {
    if (c.i < minGap || n - c.i < minGap / 2) continue;
    if (kept.some((k) => Math.abs(k.i - c.i) < minGap)) continue;
    kept.push(c);
  }
  return kept.map((c) => c.i).sort((a, b) => a - b);
}

/** How much the picture changes, one byte per ACTIVITY_PER_SEC slot: the change over the slot times ACTIVITY_SCALE, held to 255. */
export function activityOf(change: ReadonlyArray<number>): Uint8Array {
  const out = new Uint8Array(change.length);
  for (let b = 0; b < change.length; b++) out[b] = Math.min(255, Math.round(change[b] * ACTIVITY_SCALE));
  return out;
}

/** Analysis frames a second: the file's own rate (so a cut is found to the frame) up to this. */
export const MAX_ANALYSE_FPS = 60;
export const analyseFps = (fps: number | undefined): number => (fps && fps > 1 ? Math.min(MAX_ANALYSE_FPS, Math.round(fps * 1000) / 1000) : 30);

/** ffmpeg arguments that decode the first video stream of `input` to small grey frames on stdout, at a constant `fps` (so frame i is at i / fps). */
export function shotDecodeArgs(input: string, fps: number): string[] {
  return ['-hide_banner', '-loglevel', 'error', '-i', input, '-map', '0:v:0', '-an', '-sn', '-dn',
    '-vf', `fps=${fps},scale=${ANALYSE_W}:${ANALYSE_H}:flags=area,format=gray`, '-f', 'rawvideo', 'pipe:1'];
}

export interface ShotAnalysis { fps: number; frames: number; /** Seconds, the first frame of each new shot. */ cuts: number[]; activity: Uint8Array }

export function analyse(scorer: Pick<FrameScorer, 'diff' | 'skip' | 'change'>, fps: number): ShotAnalysis {
  const cuts = findCutFrames(scorer.diff, scorer.skip, fps).map((i) => Math.round((i / fps) * 1000) / 1000);
  return { fps, frames: scorer.diff.length, cuts, activity: activityOf(scorer.change) };
}
