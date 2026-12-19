/**
 * How captions look and move: the stored shape (EditDoc.captions), the
 * preset gallery, and the exact rules that turn a look into sizes, places
 * and per-word animation states. Pure and dependency-free (type imports
 * only) so the export engine can run or port it and draw the same thing.
 * Mirrors backend/src/utils/captionSchema.ts, which cleans what is saved.
 * Which words go in which cue is lib/edit/captions.ts.
 *
 * UNITS (preview and export use the same numbers):
 * - `size`: font size in percent of the canvas's SHORT side (1080 px at
 *   1080p in every format), so a look reads the same in 16:9, 9:16 and 1:1.
 *   `fontPx(look, w, h)`; the preview uses `fontCqw` (percent of width).
 * - `stroke`, `radius`, box padding, line height, shadow: in em (times the
 *   font size). Box padding is BOX_PAD_X / BOX_PAD_Y; lines are LINE_HEIGHT.
 * - Position: the cue block is centred horizontally and never wider than
 *   `safeWidth(format)` of the canvas; vertically `place` picks which edge
 *   of the block sits at `yOf(look, format)` percent of the canvas height
 *   (top edge, centre, bottom edge). Defaults keep clear of phone app UI.
 * - Lines: each line is its words on one row, aligned by `align` inside
 *   the safe width, LINE_HEIGHT em apart; with a `box`, each line's box is
 *   the line's text plus BOX_PAD_X em each side and BOX_PAD_Y em above and
 *   below (corner `radius` em), and lines are LINE_HEIGHT + 2 * BOX_PAD_Y em
 *   apart. A space is the font's own space advance.
 * - Fit: when the widest line (with its box padding) is wider than the safe
 *   width (wide glyphs, long words) the whole cue is scaled down uniformly
 *   until it fits, about the aligned edge (centre for 'center').
 * - Outline: a stroke of 2 * `stroke` em centred on the glyph outline, drawn
 *   under the fill, so `stroke` em shows outside the letters. Shadow:
 *   SHADOW offset and blur in em, drawn under everything.
 * - 'box' pill: the active word's advance plus PILL_PAD_X (0.12) em each
 *   side, the line's height, `radius` em corners; no outline or shadow on
 *   that word. 'karaoke': the active word is drawn in `color`, then again in
 *   `highlight` clipped to the left `fill` share of its advance width.
 * Colours: '#rrggbb', '#rrggbbaa', a brand token ('@accent', '@text:cc'...)
 * resolved with lib/stage/brand.ts brandColor, or '' for none.
 */

export type CaptionFormat = 'landscape' | 'portrait' | 'square';
export type CaptionCase = 'as-is' | 'upper' | 'lower';
export type CaptionPlace = 'top' | 'middle' | 'bottom';
export type CaptionAlign = 'center' | 'left' | 'right';
export type CaptionAnimation = 'none' | 'word' | 'box' | 'karaoke' | 'pop' | 'reveal';

export const CAPTION_ANIMATIONS: readonly CaptionAnimation[] = ['none', 'word', 'box', 'karaoke', 'pop', 'reveal'];
export const CAPTION_CASES: readonly CaptionCase[] = ['as-is', 'upper', 'lower'];
export const CAPTION_PLACES: readonly CaptionPlace[] = ['top', 'middle', 'bottom'];
export const CAPTION_ALIGNS: readonly CaptionAlign[] = ['center', 'left', 'right'];

export interface CaptionLook {
  /** '@heading' | '@body' (the brand kit's fonts) or a font name from lib/stage/brand.ts FONTS. */
  font: string;
  /** 400..900. */
  weight: number;
  /** Percent of the canvas's short side, 2..12. */
  size: number;
  case: CaptionCase;
  /** Words not yet active. */
  color: string;
  /** The active word ('word'), the fill ('karaoke'), or the pill behind the active word ('box'). */
  highlight: string;
  /** Text colour of the active word in 'box' (it sits on `highlight`). */
  activeText: string;
  /** Box behind each line; '' for none. */
  box: string;
  /** Outline colour; drawn only when `stroke` > 0. */
  outline: string;
  /** Outline width, em, 0..0.3. */
  stroke: number;
  shadow: boolean;
  /** Corner radius of the line box and the active-word pill, em, 0..0.6. */
  radius: number;
  align: CaptionAlign;
  place: CaptionPlace;
  /** Percent of canvas height per format, when moved off the default. */
  y: Partial<Record<CaptionFormat, number>>;
  lines: 1 | 2;
  /** Most width units on a line (a wide character such as CJK or emoji counts 2), 8..60. */
  maxChars: number;
  /** Most words on a line, 0 for no limit. */
  maxWords: number;
  animation: CaptionAnimation;
}

/** EditDoc.captions. Times are SOURCE seconds of a word's start, so fixes follow the words through cuts. */
export interface EditCaptions {
  on: boolean;
  /** The preset (or 'custom') the look came from; 'default' in old docs means 'clean'. */
  style: string;
  /** The look; absent in old docs, then the preset named by `style`. */
  look?: CaptionLook;
  /** A new cue starts at the word starting here. */
  splits?: number[];
  /** No automatic cue break before the word starting here (kept together while it fits). */
  joins?: number[];
  /** A new line starts at the word starting here (a new cue in one-line looks). */
  lineBreaks?: number[];
  /** Words starting inside a range are not captioned (still heard). */
  hidden?: Array<{ start: number; end: number }>;
}

export const LINE_HEIGHT = 1.22;
export const BOX_PAD_X = 0.32;
export const BOX_PAD_Y = 0.08;
/** Drop shadow when `shadow`: offset y, blur, colour. */
export const SHADOW = { y: 0.05, blur: 0.16, color: '#000000a6' } as const;
/** 'pop': the cue grows from POP_FROM to full size over POP_SEC, ease-out. */
export const POP_SEC = 0.14;
export const POP_FROM = 0.82;
/** 'reveal': each word fades in over REVEAL_SEC from its start. */
export const REVEAL_SEC = 0.08;

const BASE: CaptionLook = {
  font: 'Inter', weight: 700, size: 4.4, case: 'as-is', color: '#ffffff', highlight: '@accent', activeText: '#000000',
  box: '', outline: '#000000', stroke: 0, shadow: true, radius: 0.18, align: 'center', place: 'bottom', y: {},
  lines: 2, maxChars: 38, maxWords: 0, animation: 'none',
};

export interface CaptionPreset { id: string; name: string; look: CaptionLook }
const preset = (id: string, name: string, look: Partial<CaptionLook>): CaptionPreset => ({ id, name, look: { ...BASE, ...look } });

/** The gallery, modelled on what creators pick in Riverside, Descript, Submagic and CapCut. */
export const CAPTION_PRESETS: readonly CaptionPreset[] = [
  preset('clean', 'Clean subtitle', { font: 'Inter', weight: 600, size: 4.2, box: '#000000b8', shadow: false, maxChars: 40 }),
  preset('bold', 'Bold highlight', { font: 'Montserrat', weight: 800, size: 6, stroke: 0.14, maxChars: 22, place: 'middle', y: { landscape: 72, square: 70, portrait: 64 }, animation: 'word' }),
  preset('karaoke', 'Karaoke fill', { font: 'Poppins', weight: 800, size: 5.6, color: '#ffffff', highlight: '#ffd400', stroke: 0.12, maxChars: 26, animation: 'karaoke' }),
  preset('pop', 'One word pop', { font: 'Montserrat', weight: 900, size: 9, case: 'upper', stroke: 0.16, lines: 1, maxChars: 14, maxWords: 1, place: 'middle', y: { landscape: 70, square: 66, portrait: 62 }, animation: 'pop' }),
  preset('outline', 'Outlined caps', { font: 'Oswald', weight: 700, size: 6.2, case: 'upper', stroke: 0.2, shadow: false, maxChars: 26 }),
  preset('brand', 'Brand box', { font: '@heading', weight: 700, size: 4.6, color: '@background', box: '@accent', shadow: false, radius: 0.3, maxChars: 34 }),
  preset('minimal', 'Minimal lower', { font: 'Inter', weight: 500, size: 3.4, lines: 1, maxChars: 48, align: 'center' }),
  preset('shorts', 'Big shorts', { font: 'Montserrat', weight: 900, size: 8, case: 'upper', stroke: 0.14, lines: 2, maxChars: 16, maxWords: 3, place: 'middle', y: { landscape: 68, square: 64, portrait: 60 }, animation: 'box', radius: 0.22 }),
  preset('reveal', 'Word by word', { font: 'Space Grotesk', weight: 700, size: 5.2, stroke: 0.1, maxChars: 28, animation: 'reveal' }),
];

export const DEFAULT_PRESET = 'clean';

export function presetById(id: string): CaptionPreset | undefined {
  return CAPTION_PRESETS.find((p) => p.id === id);
}

/** The look to draw: the stored one, or the preset named by `style` (old docs), or 'clean'. */
export function resolveLook(captions: Pick<EditCaptions, 'style' | 'look'> | undefined): CaptionLook {
  if (captions?.look) return captions.look;
  return (presetById(captions?.style ?? '') ?? presetById(DEFAULT_PRESET)!).look;
}

/** Default vertical place (percent of canvas height) per place and format; portrait keeps clear of phone app buttons and the post text. */
const DEFAULT_Y: Record<CaptionPlace, Record<CaptionFormat, number>> = {
  top: { landscape: 7, square: 8, portrait: 14 },
  middle: { landscape: 50, square: 50, portrait: 50 },
  bottom: { landscape: 92, square: 90, portrait: 76 },
};

export function yOf(look: CaptionLook, format: CaptionFormat): number {
  const y = look.y[format];
  return typeof y === 'number' ? y : DEFAULT_Y[look.place][format];
}

/** Widest a cue may be, as a share of the canvas width (portrait keeps clear of the buttons on the right of phone apps). */
export function safeWidth(format: CaptionFormat): number {
  return format === 'portrait' ? 0.84 : 0.9;
}

const ASPECT: Record<CaptionFormat, number> = { landscape: 16 / 9, portrait: 9 / 16, square: 1 };

/** Font size in px on a canvas of w by h. */
export function fontPx(look: CaptionLook, w: number, h: number): number {
  return (look.size / 100) * Math.min(w, h);
}

/** Font size in cqw (percent of the canvas width) for the preview. */
export function fontCqw(look: CaptionLook, format: CaptionFormat): number {
  const shortOverWidth = ASPECT[format] >= 1 ? 1 / ASPECT[format] : 1;
  return look.size * shortOverWidth;
}

/** Average advance of one width unit in em, for planning how many units fit (the fit rule catches the rest). */
const UNIT_EM = { normal: 0.56, upper: 0.66 };

/**
 * Width units a line may hold: the look's `maxChars`, lowered when that many
 * would not fit across the safe width at this size and format.
 */
export function lineCapacity(look: CaptionLook, format: CaptionFormat): number {
  const shortOverWidth = ASPECT[format] >= 1 ? 1 / ASPECT[format] : 1;
  const fontOfWidth = (look.size / 100) * shortOverWidth;
  const unit = (look.case === 'upper' ? UNIT_EM.upper : UNIT_EM.normal) * (look.weight >= 800 ? 1.08 : 1);
  const fits = Math.floor((safeWidth(format) - 2 * BOX_PAD_X * fontOfWidth) / (fontOfWidth * unit));
  return Math.max(4, Math.min(look.maxChars, fits));
}

const WIDE = /[ᄀ-ᅟ⺀-꓏가-힣豈-﫿︰-﹏＀-｠￠-￦]|[\u{1F300}-\u{1FAFF}\u{20000}-\u{3FFFD}]/u;

/** Width units of a text: a wide character (CJK, Hangul, full-width, emoji) counts 2, a combining mark 0, anything else 1. */
export function widthOf(text: string): number {
  let n = 0;
  for (const ch of text) {
    if (/\p{M}|‍|️/u.test(ch)) continue;
    n += WIDE.test(ch) ? 2 : 1;
  }
  return n;
}

export function applyCase(text: string, c: CaptionCase): string {
  return c === 'upper' ? text.toLocaleUpperCase() : c === 'lower' ? text.toLocaleLowerCase() : text;
}

/** One word's state at a moment, for drawing. `fill` 0..1 is the karaoke fill; `alpha` the opacity; `active` the spoken word. */
export interface WordState { active: boolean; spoken: boolean; fill: number; alpha: number }
interface Timed { start: number; end: number }

/** The active word of a cue at `t`: the last one that has started (the first before any has). */
export function activeIndex(words: ReadonlyArray<Timed>, t: number): number {
  let hit = 0;
  for (let i = 0; i < words.length; i++) if (words[i].start <= t + 1e-6) hit = i;
  return hit;
}

/** How each word of a cue is drawn at EDITED time `t` (see the animation list in captions.ts). */
export function wordStates(words: ReadonlyArray<Timed>, t: number, animation: CaptionAnimation): WordState[] {
  const now = activeIndex(words, t);
  return words.map((w, i) => {
    const spoken = i < now || (i === now && t >= w.end);
    const len = Math.max(0.001, w.end - w.start);
    const fill = animation !== 'karaoke' ? 0 : i < now ? 1 : i > now ? 0 : Math.min(1, Math.max(0, (t - w.start) / len));
    const alpha = animation !== 'reveal' ? 1 : t < w.start ? 0 : Math.min(1, (t - w.start) / REVEAL_SEC);
    return { active: i === now && animation !== 'none', spoken, fill, alpha };
  });
}

/** 'pop': the cue's scale at `t` (1 for every other animation). Ease-out cubic from POP_FROM. */
export function cueScale(cueStart: number, t: number, animation: CaptionAnimation): number {
  if (animation !== 'pop') return 1;
  const k = Math.min(1, Math.max(0, (t - cueStart) / POP_SEC));
  return POP_FROM + (1 - POP_FROM) * (1 - (1 - k) ** 3);
}

/** True when two looks draw the same (key order and the order of `y` entries do not matter). */
export function sameLook(a: CaptionLook, b: CaptionLook): boolean {
  const keys = Object.keys(a) as Array<keyof CaptionLook>;
  if (keys.length !== Object.keys(b).length) return false;
  return keys.every((k) => (k === 'y' ? (['landscape', 'portrait', 'square'] as const).every((f) => a.y[f] === b.y[f]) : a[k] === b[k]));
}
