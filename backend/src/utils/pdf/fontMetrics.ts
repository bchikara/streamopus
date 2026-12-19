/**
 * Advance widths (1/1000 em) of the standard Helvetica faces for printable
 * ASCII 32..126, from Adobe's Core 14 AFM files. Oblique shares Helvetica's
 * widths. Latin-1 and the other WinAnsi characters use an average width, which
 * is close enough for centring a name. Used to centre and wrap text in
 * utils/pdf/pdfDoc.ts.
 */

export type FontName = 'Helvetica' | 'Helvetica-Bold' | 'Helvetica-Oblique';
export const HELVETICA: FontName = 'Helvetica';
export const HELVETICA_BOLD: FontName = 'Helvetica-Bold';
export const HELVETICA_OBLIQUE: FontName = 'Helvetica-Oblique';

const REGULAR = [
  278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278,
  556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 278, 278, 584, 584, 584, 556,
  1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778,
  667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556,
  333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556,
  556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584,
];

const BOLD = [
  278, 333, 474, 556, 556, 889, 722, 238, 333, 333, 389, 584, 278, 333, 278, 278,
  556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 333, 333, 584, 584, 584, 611,
  975, 722, 722, 722, 722, 667, 611, 778, 722, 278, 556, 722, 611, 833, 722, 778,
  667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 333, 278, 333, 584, 556,
  333, 556, 611, 556, 611, 556, 333, 611, 611, 278, 278, 556, 278, 889, 611, 611,
  611, 611, 389, 556, 333, 611, 556, 778, 556, 556, 500, 389, 280, 389, 584,
];

const table = (font: FontName): number[] => (font === 'Helvetica-Bold' ? BOLD : REGULAR);

/** Width of one character in 1/1000 em. */
export function charWidth(ch: string, font: FontName): number {
  const c = ch.codePointAt(0) ?? 63;
  if (c >= 32 && c <= 126) return table(font)[c - 32];
  return font === 'Helvetica-Bold' ? 611 : 556;
}

/** Width of a string in points at `size`. */
export function textWidth(s: string, font: FontName, size: number): number {
  let w = 0;
  for (const ch of s) w += charWidth(ch, font);
  return (w * size) / 1000;
}
