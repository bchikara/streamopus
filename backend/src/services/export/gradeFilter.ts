import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { CURVE_CHANNELS, curveIsLine, curveText, effectPlan, gaussianKernel, effectsNeutral, secondaryLut, secondaryNeutral, wheelNeutral, wheelParams, WHEELS, type Grade, type PictureEffects } from '../../utils/grade';
import type { Picture } from '../../utils/picture';

/**
 * The grade and the effects (utils/grade.ts) as ffmpeg filters.
 *
 * Grade, inside the colour chain's RGB stretch after the look (pictureFilter.ts colorFilters):
 *   curves (each channel, then master; ffmpeg curves) -> wheels (lutrgb) -> HSL secondary (lut3d of the baked LUT)
 * Effects, on the finished tile in planar RGB: blur (gblur), sharpen (an unsharp mask: gblur, then blend
 * A + k (A - B)), glow (split, gblur, blend screen at an opacity), vignette (ffmpeg vignette, natural).
 * Nothing here is written for a picture without a grade or effects, so an untouched edit keeps its graph.
 */

const num = (n: number) => (Math.round(n * 1e6) / 1e6).toString();
const EXACT = 'flags=accurate_rnd+full_chroma_int';
/** gblur's IIR passes: 6 keeps a hard edge within about 2.6 levels of a true Gaussian (measured, export-grade.check.ts). */
export const GBLUR_STEPS = 6;
/**
 * At or below this sigma a blur is ffmpeg's convolution with the Gaussian itself (7 x 7, the reference's own taps):
 * gblur's recursive filter is off by up to 11 levels on a hard edge at sigma 1 (measured, export-grade.check.ts).
 */
export const SMALL_SIGMA = 1;
const KERNEL_SCALE = 65536;
/** Half an 8-bit level: lut3d truncates (lookFilter.ts). */
const HALF_LEVEL = 0.5 / 255;

/** A grade ready for the export: its secondary's .cube file. Set by resolveGrades only, never stored. */
export interface ResolvedGrade extends Grade { hslFile?: string }

const quoted = (file: string) => `'${file.replace(/\\/g, '\\\\').replace(/'/g, "'\\''")}'`;

/** One wheel channel (grade.ts wheelAt) as a lutrgb expression; +0.5 because lutrgb truncates. */
export function wheelExpr(lift: number, gain: number, power: number): string {
  return `st(0,val/maxval);st(0,clip((ld(0)+${num(lift)}*(1-ld(0)))*${num(gain)},0,1));pow(ld(0),${num(power)})*maxval+0.5`;
}

/** The grade's filters in RGB (rgb24 in, rgb24 out); none when it changes nothing. */
export function gradeFilters(p: Picture | undefined): string[] {
  const g = p?.grade as ResolvedGrade | undefined;
  if (!g) return [];
  const out: string[] = [];
  const curves = CURVE_CHANNELS.filter((c) => !curveIsLine(g.curves?.[c]));
  if (curves.length) out.push(`curves=interp=natural:${curves.map((c) => `${c}='${curveText(g.curves?.[c] ?? [])}'`).join(':')}`);
  if (!WHEELS.every((k) => wheelNeutral(g[k]))) {
    const w = wheelParams(g);
    out.push(`lutrgb=${(['r', 'g', 'b'] as const).map((c, i) => `${c}='${wheelExpr(w.lift[i], w.gain[i], w.power[i])}'`).join(':')}`);
  }
  if (g.hslFile && !secondaryNeutral(g.hsl)) out.push(`lut3d=file=${quoted(g.hslFile)}:interp=tetrahedral`);
  return out;
}

/**
 * A 7 x 7 convolution for every plane: (1 + sharpen) times the picture less sharpen times its Gaussian blur (sharpen 0:
 * the blur alone), in integers over KERNEL_SCALE.
 */
export function kernelFilter(sigma: number, sharpen = 0): string {
  const k = gaussianKernel(sigma);
  const r = (k.length - 1) / 2;
  const cells: number[] = [];
  for (let y = -3; y <= 3; y++) for (let x = -3; x <= 3; x++) {
    const g = Math.abs(x) <= r && Math.abs(y) <= r ? k[x + r] * k[y + r] : 0;
    const v = sharpen ? (x === 0 && y === 0 ? 1 + sharpen : 0) - sharpen * g : g;
    cells.push(Math.round(v * KERNEL_SCALE));
  }
  const m = cells.join(' ');
  return `convolution=0m='${m}':1m='${m}':2m='${m}':0rdiv=${1 / KERNEL_SCALE}:1rdiv=${1 / KERNEL_SCALE}:2rdiv=${1 / KERNEL_SCALE}`;
}

const blurFilter = (sigma: number) => (sigma <= SMALL_SIGMA ? kernelFilter(sigma) : `gblur=sigma=${num(sigma)}:steps=${GBLUR_STEPS}`);

export const hasEffects = (p: Picture | undefined): boolean => !effectsNeutral(p?.effects);

/**
 * The effect statements taking `[from]` (a tile `h` high, yuv420p) to `[to]` (yuv420p). `id` keeps labels unique.
 * `rgb`: input and output are already planar RGB (the check feeds frames straight in).
 */
export function effectStatements(fx: PictureEffects | undefined, h: number, from: string, to: string, id: string, rgb = false): string[] {
  const plan = effectPlan(fx, h);
  const out: string[] = [];
  let at = `${id}e0`;
  const toRgb = rgb ? [] : [`scale=in_color_matrix=bt709:out_color_matrix=bt709:out_range=pc:${EXACT}`, 'format=gbrp'];
  const blur = plan.blur ? [blurFilter(plan.blur.sigma)] : [];
  out.push(`[${from}]${[...toRgb, ...blur].join(',') || 'null'}[${at}]`);
  if (plan.sharpen && plan.sharpen.sigma <= SMALL_SIGMA) {
    out.push(`[${at}]${kernelFilter(plan.sharpen.sigma, plan.sharpen.amount)}[${id}e1]`);
    at = `${id}e1`;
  } else if (plan.sharpen) {
    out.push(`[${at}]split[${id}sa][${id}sb]`, `[${id}sb]gblur=sigma=${num(plan.sharpen.sigma)}:steps=${GBLUR_STEPS}[${id}sc]`, `[${id}sa][${id}sc]blend=all_expr='clip(A+${num(plan.sharpen.amount)}*(A-B),0,255)'[${id}e1]`);
    at = `${id}e1`;
  }
  if (plan.glow) {
    out.push(`[${at}]split[${id}ga][${id}gb]`, `[${id}gb]${blurFilter(plan.glow.sigma)}[${id}gc]`, `[${id}ga][${id}gc]blend=all_mode=screen:all_opacity=${num(plan.glow.opacity)}[${id}e2]`);
    at = `${id}e2`;
  }
  const vignette = plan.vignette ? [`vignette=angle=${num(plan.vignette.angle)}:dither=0`] : [];
  const back = rgb ? [] : [`scale=in_color_matrix=bt709:out_color_matrix=bt709:in_range=pc:out_range=tv:${EXACT}`, 'format=yuv420p'];
  out.push(`[${at}]${[...vignette, ...back].join(',') || 'null'}[${to}]`);
  return out;
}

/** Writes a grade's secondary LUT into `workDir` (once per secondary) and names it on the grade. */
export function resolveGrade(p: Picture | undefined, workDir: string, made: Map<string, string>): Picture | undefined {
  const g = p?.grade;
  if (!p || !g?.hsl || secondaryNeutral(g.hsl)) return p;
  const key = JSON.stringify(g.hsl);
  let file = made.get(key);
  if (!file) {
    file = path.join(workDir, `hsl_${crypto.createHash('sha1').update(key).digest('hex').slice(0, 12)}.cube`);
    if (!fs.existsSync(file)) {
      const lut = secondaryLut(g.hsl);
      const lines = [`LUT_3D_SIZE ${lut.size}`];
      for (let i = 0; i < lut.data.length; i += 3) lines.push(`${(lut.data[i] + HALF_LEVEL).toFixed(7)} ${(lut.data[i + 1] + HALF_LEVEL).toFixed(7)} ${(lut.data[i + 2] + HALF_LEVEL).toFixed(7)}`);
      fs.writeFileSync(file, `${lines.join('\n')}\n`);
    }
    made.set(key, file);
  }
  return { ...p, grade: { ...g, hslFile: file } as ResolvedGrade };
}
