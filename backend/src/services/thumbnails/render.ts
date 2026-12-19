import { execFile } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { logger } from '../../utils/logger';
import { fitCap, fitFor, geometry, probeRect, thumbGraph, titleAss, titleColor, type ThumbDesign } from '../../utils/thumbDesign';
import { checkContrast, luminance, relLum, MIN_FONT_PX, type ContrastResult, type FitResult } from '../../utils/thumbText';
import { ffArgs } from '../../utils/ffmpegInput';

/**
 * Draws a thumbnail (utils/thumbDesign.ts) with ffmpeg and libass in one
 * pass, measures what is behind the title for the contrast warning, and
 * encodes it under a byte cap: YouTube refuses custom thumbnails over 2 MB.
 * JPG steps its quality down until it fits; PNG first drops to a 256-colour
 * palette, and if even that is too big it becomes a JPG (said in `converted`).
 */

export const YOUTUBE_MAX_BYTES = 2 * 1024 * 1024;
const PROBE_W = 160;
const RENDER_TIMEOUT_MS = 30_000;

export type ThumbFormat = 'png' | 'jpg';
export type ThumbWarning = 'contrast' | 'truncated' | 'no-title';

export interface RenderInput {
  design: ThumbDesign;
  /** A local picture of the frame, or null for the panel colour only. */
  framePath: string | null;
  /** A local logo picture (PNG/JPG/WebP), or null. */
  logoPath: string | null;
}

export interface Rendered {
  /** The full-size picture as lossless PNG, in a temporary folder (call `cleanup`). */
  pngPath: string;
  width: number;
  height: number;
  fit: FitResult;
  contrast: ContrastResult;
  warnings: ThumbWarning[];
  cleanup: () => void;
}

export interface Encoded { bytes: Buffer; format: ThumbFormat; converted: boolean; quality?: number; scale: number }

function run(args: string[], cwd?: string): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    execFile('ffmpeg', ffArgs('ffmpeg', ['-hide_banner', '-loglevel', 'error', ...args]), { cwd, encoding: 'buffer', maxBuffer: 64 * 1024 * 1024, timeout: RENDER_TIMEOUT_MS }, (error, stdout, stderr) => {
      if (error) reject(new Error(String(stderr ?? '').trim().slice(-400) || error.message));
      else resolve(stdout);
    });
  });
}

function workDir(): string {
  const root = path.join(os.tmpdir(), 'cue-thumbs');
  fs.mkdirSync(root, { recursive: true });
  return fs.mkdtempSync(path.join(root, 'r-'));
}

/**
 * WCAG luminance of the dark and bright ends (10th and 90th percentile) of
 * the text box in the probe picture: the title must read over every part
 * behind it, not only on average (a white sky behind half the words is the
 * common failure for white text, a dark fade for dark text).
 */
function boxLuminance(raw: Buffer, design: ThumbDesign): number[] {
  const probeH = Math.floor(raw.length / (PROBE_W * 3));
  const r = probeRect(design, PROBE_W);
  const lums: number[] = [];
  for (let y = r.y; y < Math.min(probeH, r.y + r.h); y++) {
    for (let x = r.x; x < Math.min(PROBE_W, r.x + r.w); x++) {
      const i = (y * PROBE_W + x) * 3;
      lums.push(relLum(raw[i], raw[i + 1], raw[i + 2]));
    }
  }
  if (!lums.length) return [luminance(design.panel)];
  lums.sort((a, b) => a - b);
  const at = (q: number) => lums[Math.min(lums.length - 1, Math.floor(lums.length * q))];
  return [at(0.1), at(0.9)];
}

interface Box { x0: number; y0: number; x1: number; y1: number }

/** Bounding box of the lit pixels of a grey picture, or null when nothing is lit. */
export function litBox(grey: Buffer, w: number): Box | null {
  const h = Math.floor(grey.length / w);
  let x0 = w, y0 = h, x1 = -1, y1 = -1;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (grey[y * w + x] < 60) continue;
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
    }
  }
  return x1 < 0 ? null : { x0, y0, x1, y1 };
}

/**
 * The estimated fit, corrected by measuring the title as libass really draws
 * it with the fonts this server has: the title alone, white on black, then
 * scaled so its drawn size fills the box. Fonts differ between machines, so
 * the estimate alone leaves titles too small or, with a wide fallback font,
 * too big.
 */
async function measuredFit(d: ThumbDesign, dir: string): Promise<FitResult> {
  const fit = fitFor(d);
  const probe = { ...d, textColor: '#FFFFFF', accent: '#FFFFFF', outline: d.outline };
  const ass = titleAss(probe, fit);
  if (!ass) return fit;
  const g = geometry(d.layout, d.aspect);
  fs.writeFileSync(path.join(dir, 'measure.ass'), ass, 'utf8');
  const grey = await run(['-f', 'lavfi', '-i', `color=c=black:s=${g.w}x${g.h}:d=1`, '-vf', 'ass=measure.ass,format=gray', '-frames:v', '1', '-f', 'rawvideo', 'pipe:1'], dir);
  const box = litBox(grey, g.w);
  if (!box) return fit;
  const pad = d.layout === 'tag' ? 1 : 0.97;
  const factor = Math.min((g.text.w * pad) / (box.x1 - box.x0 + 1), (g.text.h * pad) / (box.y1 - box.y0 + 1), fitCap(d) / fit.fontPx);
  return { ...fit, fontPx: Math.max(MIN_FONT_PX, Math.floor(fit.fontPx * factor)) };
}

/** Draws the design full size. */
export async function renderThumbnail(input: RenderInput): Promise<Rendered> {
  const d = input.design;
  const dir = workDir();
  const cleanup = () => fs.rmSync(dir, { recursive: true, force: true });
  try {
    const fit = await measuredFit(d, dir);
    const ass = titleAss(d, fit);
    if (ass) fs.writeFileSync(path.join(dir, 'title.ass'), ass, 'utf8');
    const hasPicture = Boolean(input.framePath);
    const hasLogo = Boolean(input.logoPath);
    const graph = thumbGraph(d, { hasPicture, hasLogo, assFile: ass ? 'title.ass' : null, probeW: PROBE_W });
    const inputs = [...(input.framePath ? ['-i', input.framePath] : []), ...(input.logoPath ? ['-i', input.logoPath] : [])];
    await run(['-y', ...inputs, '-filter_complex', graph,
      '-map', '[out]', '-frames:v', '1', 'thumb.png',
      '-map', '[probe]', '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', 'probe.raw'], dir);
    const bgLums = d.layout === 'tag' ? [luminance(d.accent)] : boxLuminance(fs.readFileSync(path.join(dir, 'probe.raw')), d);
    const outline = d.layout === 'tag' ? null : d.outline ? '#000000' : null;
    const contrast = bgLums.map((backgroundLum) => checkContrast({ textHex: titleColor(d), outlineHex: outline, backgroundLum }))
      .sort((a, b) => Number(a.ok) - Number(b.ok) || a.ratio - b.ratio)[0];
    const warnings: ThumbWarning[] = [];
    if (!fit.lines.length) warnings.push('no-title');
    else if (!contrast.ok) warnings.push('contrast');
    if (fit.truncated) warnings.push('truncated');
    const { w, h } = geometry(d.layout, d.aspect);
    return { pngPath: path.join(dir, 'thumb.png'), width: w, height: h, fit, contrast, warnings, cleanup };
  } catch (error) {
    cleanup();
    throw error;
  }
}

const scaleArg = (scale: number): string[] => (scale < 1 ? ['-vf', `scale=trunc(iw*${scale.toFixed(3)}/2)*2:-2:flags=lanczos`] : []);

/** JPG at a quality (2 best .. 31 smallest), optionally scaled down. */
export const encodeJpg = (pngPath: string, q: number, scale = 1): Promise<Buffer> =>
  run(['-i', pngPath, ...scaleArg(scale), '-pix_fmt', 'yuvj444p', '-q:v', String(q), '-frames:v', '1', '-f', 'image2', '-c:v', 'mjpeg', 'pipe:1']);

const encodePng = (pngPath: string, palette: boolean): Promise<Buffer> =>
  run(['-i', pngPath, ...(palette ? ['-filter_complex', 'split[a][b];[a]palettegen=max_colors=256:stats_mode=full[p];[b][p]paletteuse=dither=sierra2_4a'] : []),
    '-frames:v', '1', '-f', 'image2', '-c:v', 'png', '-compression_level', '9', 'pipe:1']);

/** The best JPG quality under the cap at this scale (binary search), or null when even the smallest is over. */
async function jpgUnder(pngPath: string, cap: number, scale: number): Promise<{ bytes: Buffer; q: number } | null> {
  const best = await encodeJpg(pngPath, 2, scale);
  if (best.length <= cap) return { bytes: best, q: 2 };
  let lo = 3, hi = 31, found: { bytes: Buffer; q: number } | null = null;
  while (lo <= hi) {
    const q = Math.floor((lo + hi) / 2);
    const bytes = await encodeJpg(pngPath, q, scale);
    if (bytes.length <= cap) { found = { bytes, q }; hi = q - 1; } else lo = q + 1;
  }
  return found;
}

/** JPG under the cap, shrinking the picture only when the lowest quality is still too big. */
async function fitJpg(pngPath: string, cap: number, converted: boolean): Promise<Encoded> {
  for (let scale = 1, step = 0; step < 6; step++, scale *= 0.8) {
    const got = await jpgUnder(pngPath, cap, scale);
    if (got) return { bytes: got.bytes, format: 'jpg', converted, quality: got.q, scale: Math.round(scale * 1000) / 1000 };
  }
  throw new Error('The picture could not be made small enough');
}

/** Encodes the drawn picture in the format asked for, at most `cap` bytes. */
export async function encodeUnderCap(pngPath: string, format: ThumbFormat, cap = YOUTUBE_MAX_BYTES): Promise<Encoded> {
  if (format === 'jpg') return fitJpg(pngPath, cap, false);
  const full = await encodePng(pngPath, false);
  if (full.length <= cap) return { bytes: full, format: 'png', converted: false, scale: 1 };
  const palette = await encodePng(pngPath, true);
  if (palette.length <= cap) return { bytes: palette, format: 'png', converted: false, scale: 1 };
  logger.info('Thumbnail PNG over the size cap, saving as JPG', { pngBytes: palette.length, cap });
  return fitJpg(pngPath, cap, true);
}

/** A small JPG of the drawn picture for the designer's live preview. */
export const previewJpg = (pngPath: string, maxSide = 720): Promise<Buffer> =>
  run(['-i', pngPath, '-vf', `scale='if(gt(iw,ih),${maxSide},-2)':'if(gt(iw,ih),-2,${maxSide})'`, '-q:v', '4', '-frames:v', '1', '-f', 'image2', '-c:v', 'mjpeg', 'pipe:1']);
