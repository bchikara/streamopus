import type { SubjectSample } from '../../utils/keepInFrame';

/**
 * The face finder used when no OpenCV face detector is available (checked 2026-11-25: the Python
 * AI services' venvs have no cv2; YuNet runs only where SUBJECT_PYTHON has OpenCV): skin-coloured
 * regions of a small RGB frame, as boxes, and the middle of what moved since the last frame.
 *
 * Skin is the classic YCbCr box (Chai and Ngan 1999: Cb 77..127, Cr 133..173), which holds across
 * skin tones because it ignores brightness; regions are 4-connected components of that mask, kept
 * when big enough and roughly head-shaped. It is coarse (a hand or a warm wall can pass), which is
 * why the tracker's median, still zone and dwell sit on top. Pure; checked by
 * services/clipAutoFrame/__checks__/auto-frame-render.check.ts.
 */

type Box = [number, number, number, number];

/** Smallest region kept, share of the frame's pixels. */
const MIN_AREA = 0.002;
const MAX_BLOBS = 4;
/** A pixel moved when its brightness changed by more than this. */
const MOTION_STEP = 25;
const MOTION_MIN_SHARE = 0.004;

/** True for a skin-coloured pixel. */
export function isSkin(r: number, g: number, b: number): boolean {
  const y = 0.299 * r + 0.587 * g + 0.114 * b;
  const cb = 128 - 0.168736 * r - 0.331264 * g + 0.5 * b;
  const cr = 128 + 0.5 * r - 0.418688 * g - 0.081312 * b;
  return y > 50 && cb >= 77 && cb <= 127 && cr >= 133 && cr <= 173 && r > g && r > b;
}

/** Bounding boxes of the 4-connected regions of `mask` (w x h), largest first, normalised [cx, cy, w, h]. */
export function regions(mask: Uint8Array, w: number, h: number): Box[] {
  const seen = new Uint8Array(mask.length);
  const queue = new Int32Array(mask.length);
  const found: Array<{ area: number; box: Box }> = [];
  for (let start = 0; start < mask.length; start++) {
    if (!mask[start] || seen[start]) continue;
    let head = 0;
    let tail = 0;
    queue[tail++] = start;
    seen[start] = 1;
    let x0 = w, x1 = 0, y0 = h, y1 = 0;
    while (head < tail) {
      const p = queue[head++];
      const x = p % w;
      const y = (p - x) / w;
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
      const next = [x > 0 ? p - 1 : -1, x < w - 1 ? p + 1 : -1, y > 0 ? p - w : -1, y < h - 1 ? p + w : -1];
      for (const q of next) if (q >= 0 && mask[q] && !seen[q]) { seen[q] = 1; queue[tail++] = q; }
    }
    const bw = x1 - x0 + 1;
    const bh = y1 - y0 + 1;
    const ratio = bh / bw;
    if (tail < MIN_AREA * w * h || ratio < 0.5 || ratio > 3) continue;
    found.push({ area: tail, box: [(x0 + bw / 2) / w, (y0 + bh / 2) / h, bw / w, bh / h] });
  }
  return found.sort((a, b) => b.area - a.area).slice(0, MAX_BLOBS).map((f) => f.box.map((n) => Math.round(n * 10000) / 10000) as Box);
}

/** Brightness of each pixel of an RGB frame. */
export function lumaOf(rgb: Uint8Array, w: number, h: number): Uint8Array {
  const out = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) out[i] = (0.299 * rgb[i * 3] + 0.587 * rgb[i * 3 + 1] + 0.114 * rgb[i * 3 + 2]) | 0;
  return out;
}

/** The middle of what moved between two brightness frames, its height near the top of it; null when little moved. */
export function motionCentre(luma: Uint8Array, prev: Uint8Array | null, w: number, h: number): [number, number] | null {
  if (!prev) return null;
  const xs: number[] = [];
  const ys: number[] = [];
  for (let i = 0; i < luma.length; i++) if (Math.abs(luma[i] - prev[i]) > MOTION_STEP) { xs.push(i % w); ys.push(Math.floor(i / w)); }
  if (xs.length < MOTION_MIN_SHARE * w * h) return null;
  xs.sort((a, b) => a - b);
  ys.sort((a, b) => a - b);
  const top = ys[Math.floor(ys.length * 0.1)];
  const bottom = ys[Math.floor(ys.length * 0.9)];
  return [Math.round((xs[xs.length >> 1] / w) * 10000) / 10000, Math.round(((top + 0.25 * (bottom - top)) / h) * 10000) / 10000];
}

/** One frame's sample: skin regions as faces, and what moved. Returns the frame's brightness for the next call. */
export function skinSample(rgb: Uint8Array, w: number, h: number, t: number, prevLuma: Uint8Array | null): { sample: SubjectSample; luma: Uint8Array } {
  const mask = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) mask[i] = isSkin(rgb[i * 3], rgb[i * 3 + 1], rgb[i * 3 + 2]) ? 1 : 0;
  const luma = lumaOf(rgb, w, h);
  const motion = motionCentre(luma, prevLuma, w, h);
  return { sample: { t, faces: regions(mask, w, h), ...(motion ? { motion } : {}) }, luma };
}
