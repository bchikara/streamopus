/**
 * The words on a quote card: a spoken sentence tidied into a quotable line
 * (fillers out, a stutter collapsed, curly quotes, a capital first letter),
 * then broken into balanced lines and sized to fit its box. Pure; checked by
 * utils/__checks__/quote-text.check.ts.
 *
 * Line breaks follow what designers do by hand (and what Headliner and
 * Descript's quote cards do): lines of similar length, a break after a comma
 * or dash rather than inside a phrase, never a lone word on the last line,
 * never a line that ends on "the" or "a".
 */

/** Longest quote kept, in characters (a long paragraph is not a quote card). */
export const QUOTE_MAX_CHARS = 280;
export const NAME_MAX = 60;

const FILLERS = /\b(?:um+|uh+|erm+|uhm+|hmm+)\b[,.]?\s*/gi;
const WEAK_END = new Set(['a', 'an', 'the', 'to', 'of', 'and', 'or', 'but', 'in', 'on', 'at', 'for', 'my', 'your', 'our', 'their', 'his', 'her', 'its', 'i', 'is', 'with', 'that', 'so']);
const SOFT_BREAK = /[,;:—–-]$/;
const HARD_BREAK = /[.!?]$/;

/** Straight quotes and apostrophes to typographic ones, by what sits before them. */
export function curlyQuotes(text: string): string {
  return text
    .replace(/(^|[\s([{—–-])"/g, '$1“')
    .replace(/"/g, '”')
    .replace(/(^|[\s([{—–-])'/g, '$1‘')
    .replace(/'/g, '’');
}

/** Text safe for a card: one line, no ASS tag openers, no control characters. */
export function plainText(text: string, max: number): string {
  return text
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/[{]/g, '(').replace(/[}]/g, ')')
    .replace(/\\/g, '/')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max)
    .trim();
}

/**
 * A spoken sentence as a quote: fillers ("um", "uh") out, a repeated word
 * ("I I think") said once, surrounding quote marks dropped (the card draws
 * its own), first letter capital, curly quotes inside.
 */
export function tidyQuote(spoken: string): string {
  let t = plainText(spoken, QUOTE_MAX_CHARS * 2).replace(FILLERS, '');
  t = t.replace(/\b(\w+)(\s+\1\b)+/gi, '$1');
  t = t.replace(/^[\s"'“”‘’]+|[\s"'“”‘’]+$/g, '');
  t = t.replace(/\s+([,.!?;:])/g, '$1').replace(/\s+/g, ' ').trim();
  if (t) t = t[0].toUpperCase() + t.slice(1);
  return curlyQuotes(t).slice(0, QUOTE_MAX_CHARS).trim();
}

/** The quote wrapped in curly marks, for layouts that do not draw a big mark of their own. */
export const wrapQuote = (text: string): string => `“${text}”`;

const lineLen = (words: readonly string[], from: number, to: number): number => {
  let n = to - from - 1;
  for (let i = from; i < to; i++) n += words[i].length;
  return n;
};

/** What a line ending at word `end - 1` costs: its slack squared, plus how bad a place to break it is. */
function lineCost(words: readonly string[], from: number, to: number, maxChars: number, last: boolean): number {
  const len = lineLen(words, from, to);
  if (len > maxChars && to - from > 1) return Number.POSITIVE_INFINITY;
  const slack = Math.max(0, maxChars - len);
  let cost = last ? (slack * slack) / 4 : slack * slack;
  const end = words[to - 1];
  if (!last) {
    const bare = end.toLowerCase().replace(/[^\p{L}']/gu, '');
    if (WEAK_END.has(bare)) cost += maxChars * maxChars * 0.35;
    if (HARD_BREAK.test(end)) cost -= maxChars * maxChars * 0.3;
    else if (SOFT_BREAK.test(end)) cost -= maxChars * maxChars * 0.2;
  }
  // A lone short word left on the last line reads as a mistake.
  if (last && to - from === 1 && words.length > 2) cost += maxChars * maxChars;
  return cost;
}

/**
 * The text as lines of at most `maxChars` (a longer single word stands
 * alone), chosen together so they come out balanced: least total cost over
 * every way to break it (Knuth-Plass, simplified).
 */
export function breakLines(text: string, maxChars: number): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  const limit = Math.max(4, Math.floor(maxChars));
  const n = words.length;
  const best = new Array<number>(n + 1).fill(Number.POSITIVE_INFINITY);
  const from = new Array<number>(n + 1).fill(0);
  best[0] = 0;
  for (let to = 1; to <= n; to++) {
    for (let start = to - 1; start >= 0; start--) {
      if (lineLen(words, start, to) > limit && to - start > 1) break;
      const c = best[start] + lineCost(words, start, to, limit, to === n);
      if (c < best[to]) { best[to] = c; from[to] = start; }
    }
  }
  const lines: string[] = [];
  for (let to = n; to > 0; to = from[to]) lines.unshift(words.slice(from[to], to).join(' '));
  return lines;
}

export interface FitBox { width: number; height: number }
export interface FitFont {
  /** Average character width as a share of the font size (0.53 for Inter). */
  charWidth: number;
  /** Line height as a share of the font size. */
  lineHeight: number;
}
export interface FittedText { size: number; lines: string[] }

/**
 * The largest font size between `min` and `max` at which the text, broken
 * into balanced lines, fits the box. At `min` it is returned as it is (the
 * text length cap keeps that inside any card).
 */
export function fitText(text: string, box: FitBox, font: FitFont, range: { min: number; max: number }): FittedText {
  const min = Math.max(8, Math.round(range.min));
  let size = Math.max(min, Math.round(range.max));
  for (;;) {
    const maxChars = Math.floor(box.width / (size * font.charWidth));
    const lines = breakLines(text, maxChars);
    const longest = lines.reduce((m, l) => Math.max(m, l.length), 0);
    const fits = lines.length * size * font.lineHeight <= box.height && longest * size * font.charWidth <= box.width * 1.02;
    if (fits || size <= min) return { size, lines };
    size = Math.max(min, Math.floor(size * 0.94));
  }
}
