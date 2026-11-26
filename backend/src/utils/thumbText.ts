/**
 * Thumbnail title fitting and contrast (pure; checked by
 * utils/__checks__/thumb-text.check.ts). The renderer draws the title with
 * libass, so widths here are estimates of a bold sans or serif glyph in ems
 * (the font size), with a safety margin: a title that fits here stays inside
 * its box when drawn. Two lines at most; the break that balances the lines is
 * preferred (YouTube and Canva covers read best as two even lines).
 */

/** Line height libass gives these fonts (ascent + descent), in font sizes. */
export const LINE_HEIGHT = 1.21;
export const MAX_LINES = 2;
export const MIN_FONT_PX = 28;
/** Width estimates are multiplied by this so real glyphs never run over. */
const SAFETY = 1.05;

const NARROW = new Set("iljI.,:;!|'`");
const SEMI = new Set('frtJ()[]-"/ ');
const WIDE = new Set('mwMW@%');

/** How wide each font draws bold text against the generic table (1 = Inter Bold). */
const FONT_WIDTH: Readonly<Record<string, number>> = {
  Inter: 1, Manrope: 1.02, 'Space Grotesk': 1.02, Poppins: 1.1, Montserrat: 1.14,
  Oswald: 0.74, 'Bebas Neue': 0.7, 'Playfair Display': 0.98, 'DM Serif Display': 0.96, Merriweather: 1.08,
};

/** One character's advance in ems of a bold sans. */
function charEm(ch: string): number {
  if (NARROW.has(ch)) return 0.3;
  if (SEMI.has(ch)) return ch === ' ' ? 0.28 : 0.42;
  if (WIDE.has(ch)) return 0.94;
  if (/[A-Z]/.test(ch)) return 0.7;
  if (/[0-9]/.test(ch)) return 0.58;
  if (/[a-z]/.test(ch)) return 0.55;
  return 0.72;
}

/** Estimated width of a line in pixels at this font size. */
export function textWidth(text: string, fontPx: number, font = 'Inter'): number {
  let em = 0;
  for (const ch of text) em += charEm(ch);
  return em * fontPx * (FONT_WIDTH[font] ?? 1.05) * SAFETY;
}

export interface FitBox { w: number; h: number }
export interface FitResult { lines: string[]; fontPx: number; truncated: boolean }

/** Tidies a title: one line of text, single spaces, at most 90 characters. */
export function cleanTitle(raw: unknown, caps = false): string {
  const t = (typeof raw === 'string' ? raw : '').replace(/[\r\n\t]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 90);
  return caps ? t.toUpperCase() : t;
}

/** Every way to cut the words into one or two lines, balanced ones first. */
function splits(words: string[], font: string): string[][] {
  const out: string[][] = [[words.join(' ')]];
  const two: Array<{ lines: string[]; diff: number }> = [];
  for (let i = 1; i < words.length; i++) {
    const lines = [words.slice(0, i).join(' '), words.slice(i).join(' ')];
    two.push({ lines, diff: Math.abs(textWidth(lines[0], 100, font) - textWidth(lines[1], 100, font)) });
  }
  two.sort((a, b) => a.diff - b.diff);
  return out.concat(two.map((s) => s.lines));
}

/** The biggest size at which these lines fit the box. */
function sizeFor(lines: string[], box: FitBox, font: string, maxPx: number): number {
  const byHeight = box.h / (lines.length * LINE_HEIGHT);
  const widest = Math.max(...lines.map((l) => textWidth(l, 100, font) / 100));
  const byWidth = widest > 0 ? box.w / widest : maxPx;
  return Math.floor(Math.min(maxPx, byHeight, byWidth));
}

/** Cuts the title to what fits on two lines at the smallest size, ending in an ellipsis. */
function truncate(words: string[], box: FitBox, font: string): FitResult {
  const kept: string[] = [];
  for (const w of words) {
    const tryLines = [...kept, w];
    const fit = fitTitle(`${tryLines.join(' ')}...`, box, font, MIN_FONT_PX, true);
    if (fit.fontPx < MIN_FONT_PX) break;
    kept.push(w);
  }
  const text = kept.length ? `${kept.join(' ')}...` : '...';
  return { ...fitTitle(text, box, font, MIN_FONT_PX, true), truncated: true };
}

/**
 * The largest font size (up to maxPx) at which the title fits the box on one
 * or two lines. A title too long even at MIN_FONT_PX is cut short.
 */
export function fitTitle(title: string, box: FitBox, font = 'Inter', maxPx = 200, noTruncate = false): FitResult {
  const words = title.split(' ').filter(Boolean);
  if (!words.length) return { lines: [], fontPx: 0, truncated: false };
  let best: FitResult = { lines: [title], fontPx: 0, truncated: false };
  for (const lines of splits(words, font)) {
    const px = sizeFor(lines, box, font, maxPx);
    if (px > best.fontPx) best = { lines, fontPx: px, truncated: false };
  }
  if (best.fontPx >= MIN_FONT_PX || noTruncate) return best;
  return truncate(words, box, font);
}

/** WCAG relative luminance of a #rgb or #rrggbb colour. */
export function luminance(hex: string): number {
  const [r, g, b] = rgbOf(hex);
  return relLum(r, g, b);
}

export function rgbOf(hex: string): [number, number, number] {
  let h = hex.replace('#', '');
  if (h.length === 3) h = h.split('').map((c) => c + c).join('');
  const n = parseInt(h.slice(0, 6), 16);
  return Number.isFinite(n) ? [(n >> 16) & 255, (n >> 8) & 255, n & 255] : [0, 0, 0];
}

export function relLum(r: number, g: number, b: number): number {
  const ch = (v: number) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * ch(r) + 0.7152 * ch(g) + 0.0722 * ch(b);
}

/** WCAG contrast ratio of two luminances, 1..21. */
export const contrastRatio = (a: number, b: number): number => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);

/** Large text (a thumbnail title) needs 3:1 (WCAG 1.4.3 large text). */
export const MIN_CONTRAST = 3;

export interface ContrastInput { textHex: string; outlineHex: string | null; backgroundLum: number }
export interface ContrastResult { ratio: number; outlineRatio: number | null; ok: boolean }

/**
 * Whether the title reads against what is behind it. An outline counts: white
 * text with a black outline reads on a white sky, so the check passes when
 * either the text or its outline stands out from the background.
 */
export function checkContrast(c: ContrastInput): ContrastResult {
  const ratio = contrastRatio(luminance(c.textHex), c.backgroundLum);
  const outlineRatio = c.outlineHex ? contrastRatio(luminance(c.outlineHex), c.backgroundLum) : null;
  const ok = ratio >= MIN_CONTRAST || (outlineRatio !== null && outlineRatio >= MIN_CONTRAST + 1.5);
  return { ratio: Math.round(ratio * 100) / 100, outlineRatio: outlineRatio === null ? null : Math.round(outlineRatio * 100) / 100, ok };
}
