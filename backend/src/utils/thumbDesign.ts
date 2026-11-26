/**
 * A thumbnail's design and how it is drawn (pure; checked by
 * utils/__checks__/thumb-text.check.ts and the render check in
 * services/thumbnails/__checks__/). Four layouts, after the covers that work
 * on YouTube, Spotify and Shorts (and Canva's most used templates):
 * - bottom: the frame full bleed, a dark fade at the bottom, the title over it;
 * - panel: a brand-colour panel beside (wide) or under (tall, square) the frame;
 * - center: the frame dimmed, a big centred title;
 * - tag: the frame untouched, the title on accent label boxes in the corner.
 * Sizes are what the platforms ask for: YouTube 1280x720, Shorts/Reels/TikTok
 * 1080x1920, square 1400x1400 (Apple Podcasts' smallest episode art).
 */

import { cleanTitle, fitTitle, LINE_HEIGHT, luminance, contrastRatio, type FitResult } from './thumbText';

export const THUMB_ASPECTS = ['16:9', '9:16', '1:1'] as const;
export type ThumbAspect = (typeof THUMB_ASPECTS)[number];
export const THUMB_LAYOUTS = ['bottom', 'panel', 'center', 'tag'] as const;
export type ThumbLayout = (typeof THUMB_LAYOUTS)[number];
export const THUMB_SIZE: Readonly<Record<ThumbAspect, { w: number; h: number }>> = {
  '16:9': { w: 1280, h: 720 }, '9:16': { w: 1080, h: 1920 }, '1:1': { w: 1400, h: 1400 },
};
export const THUMB_FONTS = ['Inter', 'Manrope', 'Space Grotesk', 'Poppins', 'Montserrat', 'Oswald', 'Bebas Neue', 'Playfair Display', 'DM Serif Display', 'Merriweather'] as const;

export interface ThumbDesign {
  aspect: ThumbAspect;
  layout: ThumbLayout;
  /** The frame, seconds on the source's clock; null: no picture, the panel colour fills it. */
  t: number | null;
  /** Where the crop sits across and down the frame, 0..1. */
  focusX: number;
  focusY: number;
  title: string;
  caps: boolean;
  font: string;
  textColor: string;
  /** A dark outline and shadow around the title. */
  outline: boolean;
  accent: string;
  panel: string;
  logo: boolean;
}

export const DEFAULT_DESIGN: ThumbDesign = {
  aspect: '16:9', layout: 'bottom', t: null, focusX: 0.5, focusY: 0.4, title: '', caps: false,
  font: 'Inter', textColor: '#FFFFFF', outline: true, accent: '#C7F000', panel: '#121316', logo: false,
};

const hex = (v: unknown, d: string): string => {
  if (typeof v !== 'string' || !/^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(v)) return d;
  return v.length === 4 ? `#${v.slice(1).split('').map((c) => c + c).join('')}`.toUpperCase() : v.toUpperCase();
};
const unit = (v: unknown, d: number): number => (typeof v === 'number' && Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : d);
const pick = <T extends string>(list: readonly T[], v: unknown, d: T): T => ((list as readonly string[]).includes(String(v)) ? (v as T) : d);

/** Every field checked; anything unknown or out of range falls back to the default. */
export function sanitizeDesign(input: unknown, base: ThumbDesign = DEFAULT_DESIGN): ThumbDesign {
  const d = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>;
  const t = typeof d.t === 'number' && Number.isFinite(d.t) && d.t >= 0 ? Math.round(d.t * 1000) / 1000 : d.t === null ? null : base.t;
  return {
    aspect: pick(THUMB_ASPECTS, d.aspect, base.aspect), layout: pick(THUMB_LAYOUTS, d.layout, base.layout), t,
    focusX: unit(d.focusX, base.focusX), focusY: unit(d.focusY, base.focusY),
    title: typeof d.title === 'string' ? cleanTitle(d.title) : base.title,
    caps: typeof d.caps === 'boolean' ? d.caps : base.caps, font: pick(THUMB_FONTS, d.font, base.font as (typeof THUMB_FONTS)[number]),
    textColor: hex(d.textColor, base.textColor), outline: typeof d.outline === 'boolean' ? d.outline : base.outline,
    accent: hex(d.accent, base.accent), panel: hex(d.panel, base.panel), logo: typeof d.logo === 'boolean' ? d.logo : base.logo,
  };
}

export interface Rect { x: number; y: number; w: number; h: number }
export interface Geometry {
  w: number; h: number;
  /** Where the frame is drawn. */
  picture: Rect;
  /** A solid panel in the panel colour. */
  panel: Rect | null;
  shade: 'bottom' | 'full' | null;
  text: Rect;
  align: 'left' | 'center';
  valign: 'top' | 'middle' | 'bottom';
  logo: { x: number; y: number; h: number };
}

const R = (W: number, H: number, x: number, y: number, w: number, h: number): Rect => ({ x: Math.round(x * W), y: Math.round(y * H), w: Math.round(w * W), h: Math.round(h * H) });

/** Where everything goes for this layout and shape. */
export function geometry(layout: ThumbLayout, aspect: ThumbAspect): Geometry {
  const { w: W, h: H } = THUMB_SIZE[aspect];
  const wide = aspect === '16:9';
  const tall = aspect === '9:16';
  const full = R(W, H, 0, 0, 1, 1);
  const m = Math.min(W, H);
  const logo = { h: Math.round(m * 0.1), x: 0, y: Math.round(m * 0.045) };
  logo.x = W - Math.round(m * 0.045);
  const base = { w: W, h: H, picture: full, panel: null, logo };
  if (layout === 'panel') {
    if (wide) return { ...base, picture: R(W, H, 0.46, 0, 0.54, 1), panel: R(W, H, 0, 0, 0.46, 1), shade: null, text: R(W, H, 0.04, 0.12, 0.39, 0.76), align: 'left', valign: 'middle' };
    const cut = tall ? 0.62 : 0.6;
    return { ...base, picture: R(W, H, 0, 0, 1, cut), panel: R(W, H, 0, cut, 1, 1 - cut), shade: null, text: R(W, H, 0.07, cut + 0.04, 0.86, 1 - cut - 0.08), align: 'left', valign: 'middle' };
  }
  if (layout === 'center') return { ...base, shade: 'full', text: R(W, H, 0.08, tall ? 0.3 : 0.2, 0.84, tall ? 0.4 : 0.6), align: 'center', valign: 'middle' };
  if (layout === 'tag') return { ...base, shade: null, text: R(W, H, 0.05, tall ? 0.1 : 0.07, wide ? 0.66 : 0.8, tall ? 0.22 : 0.34), align: 'left', valign: 'top' };
  return { ...base, shade: 'bottom', text: R(W, H, 0.06, tall ? 0.6 : 0.56, 0.88, tall ? 0.26 : 0.36), align: 'left', valign: 'bottom' };
}

/** Text on the accent label boxes of the tag layout: black or white, whichever reads better on the accent. */
export function tagTextColor(accent: string): string {
  const l = luminance(accent);
  return contrastRatio(l, luminance('#000000')) >= contrastRatio(l, luminance('#FFFFFF')) ? '#000000' : '#FFFFFF';
}

/** The colour the title is drawn in. */
export const titleColor = (d: ThumbDesign): string => (d.layout === 'tag' ? tagTextColor(d.accent) : d.textColor);

/** Largest title size for the shape: a two-word title should not fill the whole cover. */
export const fitCap = (d: Pick<ThumbDesign, 'aspect'>): number => {
  const { w, h } = THUMB_SIZE[d.aspect];
  return Math.round(Math.min(w, h) * (d.aspect === '16:9' ? 0.2 : 0.14));
};

/** The title fitted into its box (with room for the tag boxes' padding). */
export function fitFor(d: ThumbDesign): FitResult {
  const g = geometry(d.layout, d.aspect);
  const pad = d.layout === 'tag' ? 0.86 : 1;
  return fitTitle(cleanTitle(d.title, d.caps), { w: g.text.w * pad, h: g.text.h * pad }, d.font, fitCap(d));
}

/** ASS colour: &HAABBGGRR with alpha 0 opaque. */
export function assColor(hexColor: string, alpha = 0): string {
  const h = hexColor.replace('#', '').padEnd(6, '0');
  const a = Math.round(Math.min(255, Math.max(0, alpha))).toString(16).padStart(2, '0');
  return `&H${a}${h.slice(4, 6)}${h.slice(2, 4)}${h.slice(0, 2)}`.toUpperCase();
}

const assText = (s: string): string => s.replace(/[{}\\]/g, '');

/** Where the first line's top-left (or top-centre) goes. */
function anchor(g: Geometry, fit: FitResult): { x: number; y: number } {
  const textH = fit.lines.length * LINE_HEIGHT * fit.fontPx;
  const x = g.align === 'center' ? g.text.x + g.text.w / 2 : g.text.x;
  const y = g.valign === 'top' ? g.text.y : g.valign === 'middle' ? g.text.y + (g.text.h - textH) / 2 : g.text.y + g.text.h - textH;
  return { x: Math.round(x), y: Math.round(y) };
}

/** The title as an ASS file sized 1:1 to the picture; null without a title. */
export function titleAss(d: ThumbDesign, fit: FitResult = fitFor(d)): string | null {
  if (!fit.lines.length || fit.fontPx <= 0) return null;
  const g = geometry(d.layout, d.aspect);
  const px = fit.fontPx;
  const tag = d.layout === 'tag';
  const outline = tag ? Math.round(px * 0.18) : d.outline ? Math.max(2, Math.round(px * 0.07)) : 0;
  const shadow = !tag && d.outline ? Math.max(1, Math.round(px * 0.05)) : 0;
  const style = [
    'Title', d.font, px, assColor(titleColor(d)), assColor(titleColor(d)), assColor(tag ? d.accent : '#000000'), assColor('#000000', 110),
    -1, 0, 0, 0, 100, 100, 0, 0, tag ? 3 : 1, outline, shadow, 7, 0, 0, 0, 1,
  ].join(',');
  const { x, y } = anchor(g, fit);
  const an = g.align === 'center' ? 8 : 7;
  return [
    '[Script Info]', 'ScriptType: v4.00+', `PlayResX: ${g.w}`, `PlayResY: ${g.h}`, 'WrapStyle: 2', 'ScaledBorderAndShadow: yes', '',
    '[V4+ Styles]',
    'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding',
    `Style: ${style}`, '',
    '[Events]', 'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
    `Dialogue: 0,0:00:00.00,0:00:10.00,Title,,0,0,0,,{\\an${an}\\pos(${x},${y})}${fit.lines.map(assText).join('\\N')}`, '',
  ].join('\n');
}

const ff = (hexColor: string, alpha = 1): string => `0x${hexColor.replace('#', '')}@${alpha.toFixed(2)}`;

const SHADE_BANDS = 40;

/**
 * The dark fade at the bottom, clear at 40% height to 80% black at the bottom.
 * Each band draws over the rest below it, so every band adds a small step of
 * black and the fade has no visible edges.
 */
function bottomShade(W: number, H: number): string[] {
  const top = Math.round(H * 0.4);
  const band = (H - top) / SHADE_BANDS;
  const step = 1 - Math.pow(1 - 0.8, 1 / SHADE_BANDS);
  return Array.from({ length: SHADE_BANDS }, (_, i) => {
    const y = Math.round(top + i * band);
    return `drawbox=x=0:y=${y}:w=${W}:h=${H - y}:color=${ff('#000000', step)}:t=fill`;
  });
}

export interface GraphFiles { hasPicture: boolean; hasLogo: boolean; assFile: string | null; probeW: number }

/**
 * ffmpeg filter graph: input 0 the frame (when there is one), input 1 the
 * logo. Outputs [out] (the finished picture, rgb24) and [probe] (the
 * background without the title, probeW wide, for the contrast check).
 */
export function thumbGraph(d: ThumbDesign, f: GraphFiles): string {
  const g = geometry(d.layout, d.aspect);
  const { w: W, h: H } = g;
  const p = g.picture;
  const steps: string[] = [`color=c=${ff(d.panel)}:s=${W}x${H}:d=1,format=rgb24[base]`];
  let cur = '[base]';
  if (f.hasPicture) {
    steps.push(`[0:v]scale=${p.w}:${p.h}:force_original_aspect_ratio=increase,crop=${p.w}:${p.h}:(iw-ow)*${d.focusX.toFixed(3)}:(ih-oh)*${d.focusY.toFixed(3)},setsar=1,format=rgb24[pic]`);
    steps.push(`${cur}[pic]overlay=${p.x}:${p.y}:format=rgb[b1]`);
    cur = '[b1]';
  }
  const draws: string[] = [];
  if (g.panel) draws.push(`drawbox=x=${g.panel.x}:y=${g.panel.y}:w=${g.panel.w}:h=${g.panel.h}:color=${ff(d.panel)}:t=fill`);
  if (g.shade === 'full') draws.push(`drawbox=x=0:y=0:w=${W}:h=${H}:color=${ff('#000000', 0.45)}:t=fill`);
  if (g.shade === 'bottom') draws.push(...bottomShade(W, H));
  steps.push(`${cur}${draws.length ? draws.join(',') : 'null'},split[bg][bgp]`);
  steps.push(`[bgp]scale=${f.probeW}:-2,format=rgb24[probe]`);
  cur = '[bg]';
  if (f.assFile) { steps.push(`${cur}ass=${f.assFile}[b2]`); cur = '[b2]'; }
  if (f.hasLogo) {
    const li = f.hasPicture ? 1 : 0;
    steps.push(`[${li}:v]scale=-2:${g.logo.h},format=rgba[logo]`);
    steps.push(`${cur}[logo]overlay=${g.logo.x}-w:${g.logo.y}:format=auto[b3]`);
    cur = '[b3]';
  }
  steps.push(`${cur}format=rgb24[out]`);
  return steps.join(';');
}

/** The text box in probe pixels (the probe is the picture scaled to probeW wide). */
export function probeRect(d: ThumbDesign, probeW: number): Rect {
  const g = geometry(d.layout, d.aspect);
  const s = probeW / g.w;
  return { x: Math.floor(g.text.x * s), y: Math.floor(g.text.y * s), w: Math.max(1, Math.ceil(g.text.w * s)), h: Math.max(1, Math.ceil(g.text.h * s)) };
}
