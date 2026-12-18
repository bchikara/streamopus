import { applyColor, gainsOf, LIMITS, LUMA, linearToSrgb, orientedSize, srgbToLinear, whiteBalanceFrom, type Picture, type Placement, type Size } from '@/lib/edit/picture';

/**
 * Reading the picture the preview plays, for the colour tools: white balance (the colour clicked),
 * Auto (the whole frame) and Match colour (two people's frames). The editor's media elements are
 * loaded with CORS (lib/edit/player/channel.ts), so a frame can be drawn to a canvas and read.
 * Everything here works on the file's own pixels, before any adjustment.
 */

export interface Frame { data: Uint8ClampedArray; w: number; h: number }

/**
 * The video element shown inside `root` right now. The player keeps a second, hidden element per file, already
 * seeked to the far side of the next cut (lib/edit/player/channel.ts); after a cut that one comes first in the
 * tile, so anything that reads or draws "the" picture must take the shown one, never the first.
 */
export function shownVideo(root: ParentNode | null | undefined): HTMLVideoElement | null {
  if (!root) return null;
  const all = [...root.querySelectorAll<HTMLVideoElement>('video')];
  return all.find((v) => v.style.opacity !== '0') ?? all[0] ?? null;
}

/** The video element showing a seat right now. */
export const videoOf = (seatId: string): HTMLVideoElement | null => shownVideo(document.querySelector(`[data-seat="${CSS.escape(seatId)}"]`));

/** The current frame, at most `maxW` wide, or null when it cannot be read yet. */
export function grab(v: HTMLVideoElement, maxW = 320): Frame | null {
  if (!v.videoWidth || v.readyState < 2) return null;
  const k = Math.min(1, maxW / v.videoWidth);
  const w = Math.max(1, Math.round(v.videoWidth * k));
  const h = Math.max(1, Math.round(v.videoHeight * k));
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const g = c.getContext('2d', { willReadFrequently: true });
  if (!g) return null;
  try {
    g.drawImage(v, 0, 0, w, h);
    return { data: g.getImageData(0, 0, w, h).data, w, h };
  } catch {
    return null;
  }
}

/** The average colour (0..1) in a small square around a point given in the frame's 0..1 coordinates. */
export function colourAt(f: Frame, u: number, v: number, radius = 3): [number, number, number] {
  const cx = Math.round(u * (f.w - 1));
  const cy = Math.round(v * (f.h - 1));
  const sum = [0, 0, 0];
  let n = 0;
  for (let y = Math.max(0, cy - radius); y <= Math.min(f.h - 1, cy + radius); y++) {
    for (let x = Math.max(0, cx - radius); x <= Math.min(f.w - 1, cx + radius); x++) {
      const o = (y * f.w + x) * 4;
      sum[0] += f.data[o]; sum[1] += f.data[o + 1]; sum[2] += f.data[o + 2]; n++;
    }
  }
  return sum.map((s) => s / Math.max(1, n) / 255) as [number, number, number];
}

/**
 * A point on the tile (pixels from its top-left) as a point of the file's own frame (0..1), undoing
 * the framing: placement, then flips, then the turn.
 */
export function tileToFrame(place: Placement, p: Picture | undefined, src: Size, px: number, py: number): { u: number; v: number } {
  const o = orientedSize(p, src);
  let ox = (px - place.left) / place.scale;
  let oy = (py - place.top) / place.scale;
  if (p?.flipH) ox = o.w - ox;
  if (p?.flipV) oy = o.h - oy;
  let sx = ox;
  let sy = oy;
  if (p?.rotate === 90) { sx = oy; sy = src.h - ox; }
  else if (p?.rotate === 180) { sx = src.w - ox; sy = src.h - oy; }
  else if (p?.rotate === 270) { sx = src.w - oy; sy = ox; }
  return { u: Math.min(1, Math.max(0, sx / src.w)), v: Math.min(1, Math.max(0, sy / src.h)) };
}

/** Mean linear colour of the middle of a frame (faces sit there), after `p`'s adjustments. */
function meanLinear(f: Frame, p: Picture): [number, number, number] {
  const sum = [0, 0, 0];
  let n = 0;
  for (let y = Math.floor(f.h * 0.2); y < f.h * 0.8; y += 2) {
    for (let x = Math.floor(f.w * 0.2); x < f.w * 0.8; x += 2) {
      const o = (y * f.w + x) * 4;
      const c = applyColor(p, [f.data[o] / 255, f.data[o + 1] / 255, f.data[o + 2] / 255]);
      sum[0] += srgbToLinear(c[0]); sum[1] += srgbToLinear(c[1]); sum[2] += srgbToLinear(c[2]); n++;
    }
  }
  return sum.map((s) => s / Math.max(1, n)) as [number, number, number];
}

const round3 = (n: number) => Math.round(n * 1000) / 1000;
const clamp = (n: number, [lo, hi]: readonly [number, number]) => Math.min(hi, Math.max(lo, n));
const luma = (c: [number, number, number]) => LUMA[0] * c[0] + LUMA[1] * c[1] + LUMA[2] * c[2];

/** Gains split into exposure (overall) and white balance (colour, grey kept), within the sliders' ranges. */
function split(gains: [number, number, number]): Pick<Picture, 'exposure' | 'wb'> {
  const y = luma(gains);
  return { exposure: round3(clamp(Math.log2(y), LIMITS.exposure)), wb: gains.map((g) => round3(clamp(g / y, LIMITS.wb))) as [number, number, number] };
}

/**
 * Auto: neutral colour (grey world, held to a quarter either way so a red wall does not turn the
 * face blue), the middle of the frame brought to a natural brightness, a little contrast when the
 * picture is flat. Like iMovie's Auto, it only sets the sliders, which stay adjustable.
 */
export function autoPicture(f: Frame): Picture {
  const m = meanLinear(f, {});
  const y = luma(m);
  const wb = m.map((c) => clamp(Math.pow(y / Math.max(c, 1e-4), 0.8), [0.8, 1.25])) as [number, number, number];
  const target = srgbToLinear(0.46);
  const exposure = round3(clamp(Math.log2(target / Math.max(y, 1e-4)), [-1.2, 1.2]));
  const lum: number[] = [];
  for (let i = 0; i < f.data.length; i += 16) lum.push(0.2126 * f.data[i] + 0.7152 * f.data[i + 1] + 0.0722 * f.data[i + 2]);
  lum.sort((a, b) => a - b);
  const spread = (lum[Math.floor(lum.length * 0.98)] - lum[Math.floor(lum.length * 0.02)]) / 255;
  const out: Picture = { exposure, wb: split(wb).wb };
  if (spread < 0.7) out.contrast = round3(clamp((0.7 - spread) * 0.5, [0, 0.25]));
  return out;
}

/**
 * Match colour: this person's white balance and exposure set so the middle of their picture has
 * the same average colour as the other person's picture as it is shown (with that person's own
 * adjustments). Brightness, contrast and saturation are taken from the other person too, so the
 * two look alike, not only average alike.
 */
export function matchPicture(own: Frame, ownPic: Picture, target: Frame, targetPic: Picture): Picture {
  const want = meanLinear(target, targetPic);
  const base: Picture = { ...ownPic, brightness: targetPic.brightness, contrast: targetPic.contrast, saturation: targetPic.saturation };
  let gains = gainsOf({ wb: ownPic.wb, exposure: ownPic.exposure });
  for (let i = 0; i < 5; i++) {
    const got = meanLinear(own, { ...base, temperature: 0, tint: 0, ...split(gains) });
    gains = gains.map((g, k) => g * Math.pow(want[k] / Math.max(got[k], 1e-4), 0.9)) as [number, number, number];
  }
  return { ...base, temperature: 0, tint: 0, ...split(gains) };
}

/** White balance from a clicked colour; null when it is too dark to tell. */
export function whiteFrom(rgb: [number, number, number]): Picture['wb'] | null {
  return whiteBalanceFrom(rgb);
}

/** How bright the middle of the frame is, 0..1 (to say "too dark to tell" kindly). */
export const brightnessOf = (f: Frame): number => linearToSrgb(luma(meanLinear(f, {})));
