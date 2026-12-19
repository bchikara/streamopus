import { FONTS, isColorToken } from './brandSchema';

/**
 * EditDoc.captions and saved caption styles, cleaned before they are stored.
 * Mirrors frontend/lib/edit/captionLook.ts (shape, units and meaning of every
 * field are documented there; the cues come from frontend/lib/edit/captions.ts).
 * Additive over the first shape `{ on, style }`: a document with only those
 * two keys stays exactly that, and the editor draws the preset named by
 * `style` ('default' means 'clean').
 */

export const CAPTION_FORMATS = ['landscape', 'portrait', 'square'] as const;
export const CAPTION_ANIMATIONS = ['none', 'word', 'box', 'karaoke', 'pop', 'reveal'] as const;
export const CAPTION_CASES = ['as-is', 'upper', 'lower'] as const;
export const CAPTION_PLACES = ['top', 'middle', 'bottom'] as const;
export const CAPTION_ALIGNS = ['center', 'left', 'right'] as const;
/** Fixes per list (splits, joins, line breaks, hidden ranges). */
export const MAX_CAPTION_FIXES = 1000;

export interface CaptionLook {
  font: string; weight: number; size: number; case: (typeof CAPTION_CASES)[number];
  color: string; highlight: string; activeText: string; box: string; outline: string; stroke: number; shadow: boolean; radius: number;
  align: (typeof CAPTION_ALIGNS)[number]; place: (typeof CAPTION_PLACES)[number]; y: Partial<Record<(typeof CAPTION_FORMATS)[number], number>>;
  lines: 1 | 2; maxChars: number; maxWords: number; animation: (typeof CAPTION_ANIMATIONS)[number];
}
export interface EditCaptions {
  on: boolean; style: string; look?: CaptionLook;
  splits?: number[]; joins?: number[]; lineBreaks?: number[]; hidden?: Array<{ start: number; end: number }>;
}

type Raw = Record<string, unknown>;
const isObject = (v: unknown): v is Raw => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const round3 = (n: number) => Math.round(n * 1000) / 1000;
const num = (v: unknown, lo: number, hi: number, d: number) => (finite(v) ? round3(Math.min(hi, Math.max(lo, v))) : d);
const oneOf = <T extends string>(v: unknown, options: readonly T[], d: T): T => (options.includes(v as T) ? (v as T) : d);

/** '#rrggbb', '#rrggbbaa', a brand token, or '' (none, when allowed). */
export function captionColor(v: unknown, d: string, allowNone = false): string {
  if (allowNone && v === '') return '';
  if (typeof v === 'string' && (/^#[0-9a-f]{6}([0-9a-f]{2})?$/i.test(v) || isColorToken(v))) return v.toLowerCase();
  return d;
}

function font(v: unknown): string {
  return v === '@heading' || v === '@body' || (FONTS as readonly string[]).includes(String(v)) ? String(v) : 'Inter';
}

function ys(v: unknown): CaptionLook['y'] {
  const out: CaptionLook['y'] = {};
  if (!isObject(v)) return out;
  for (const f of CAPTION_FORMATS) if (finite(v[f])) out[f] = num(v[f], 0, 100, 50);
  return out;
}

/** A complete look from whatever was sent (missing or bad fields take the 'clean' preset's values). */
export function sanitizeCaptionLook(input: unknown): CaptionLook {
  const v = isObject(input) ? input : {};
  return {
    font: font(v.font),
    weight: Math.round(num(v.weight, 400, 900, 700) / 100) * 100,
    size: num(v.size, 2, 12, 4.2),
    case: oneOf(v.case, CAPTION_CASES, 'as-is'),
    color: captionColor(v.color, '#ffffff'),
    highlight: captionColor(v.highlight, '@accent'),
    activeText: captionColor(v.activeText, '#000000'),
    box: captionColor(v.box, '', true),
    outline: captionColor(v.outline, '#000000'),
    stroke: num(v.stroke, 0, 0.3, 0),
    shadow: v.shadow === true,
    radius: num(v.radius, 0, 0.6, 0.18),
    align: oneOf(v.align, CAPTION_ALIGNS, 'center'),
    place: oneOf(v.place, CAPTION_PLACES, 'bottom'),
    y: ys(v.y),
    lines: v.lines === 1 ? 1 : 2,
    maxChars: Math.round(num(v.maxChars, 8, 60, 40)),
    maxWords: Math.round(num(v.maxWords, 0, 12, 0)),
    animation: oneOf(v.animation, CAPTION_ANIMATIONS, 'none'),
  };
}

/** Sorted, unique take times inside [0, duration]. */
function times(v: unknown, duration: number): number[] {
  if (!Array.isArray(v)) return [];
  const out = new Set<number>();
  for (const t of v.slice(0, MAX_CAPTION_FIXES)) if (finite(t)) out.add(num(t, 0, duration, 0));
  return [...out].sort((a, b) => a - b);
}

function ranges(v: unknown, duration: number): Array<{ start: number; end: number }> {
  if (!Array.isArray(v)) return [];
  const out: Array<{ start: number; end: number }> = [];
  for (const r of v.slice(0, MAX_CAPTION_FIXES)) {
    if (!isObject(r) || !finite(r.start) || !finite(r.end)) continue;
    const start = num(r.start, 0, duration, 0);
    const end = num(r.end, 0, duration, 0);
    if (end > start) out.push({ start, end });
  }
  return out.sort((a, b) => a.start - b.start);
}

/** EditDoc.captions: `on` and `style` always; the rest only when sent (empty lists are dropped). */
export function sanitizeCaptions(input: unknown, duration: number): EditCaptions {
  const v = isObject(input) ? input : {};
  const out: EditCaptions = {
    on: v.on === true,
    style: typeof v.style === 'string' && /^[\w-]{1,40}$/.test(v.style) ? v.style : 'default',
  };
  if (isObject(v.look)) out.look = sanitizeCaptionLook(v.look);
  for (const key of ['splits', 'joins', 'lineBreaks'] as const) {
    const list = times(v[key], duration);
    if (list.length) out[key] = list;
  }
  const hidden = ranges(v.hidden, duration);
  if (hidden.length) out.hidden = hidden;
  return out;
}
