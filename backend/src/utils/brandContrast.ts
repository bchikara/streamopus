/**
 * Contrast checks for a brand kit's colours (WCAG 2.2 relative luminance):
 * the pairs Cue really draws together, each with the ratio it needs. Body
 * text needs 4.5:1; graphics and large bold text (name tags, lower thirds,
 * the accent on the page) need 3:1. Canva and Figma only warn, so this warns
 * too: a kit with a low pair still saves. Pure; twin of frontend
 * lib/stage/brandContrast.ts, checked by __checks__/brand-kit.check.ts.
 */

import type { BrandKit } from './brandSchema';

export interface ContrastPair { id: string; label: string; ratio: number; min: number; ok: boolean }

const HEX6 = /^#([0-9a-f]{6})/i;
const HEX3 = /^#([0-9a-f]{3})$/i;

/** '#rgb', '#rrggbb' or '#rrggbbaa' as [r, g, b] 0-255 (alpha ignored); null for anything else. */
function rgb(hex: string): [number, number, number] | null {
  const m6 = HEX6.exec(hex);
  const h = m6 ? m6[1] : HEX3.exec(hex)?.[1].split('').map((c) => c + c).join('');
  if (!h) return null;
  return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16)) as [number, number, number];
}

export function luminance(hex: string): number {
  const c = rgb(hex);
  if (!c) return 0;
  const [r, g, b] = c.map((v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** The contrast ratio of two colours, 1 to 21, rounded to two places. */
export function contrastRatio(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return Math.round(((hi + 0.05) / (lo + 0.05)) * 100) / 100;
}

const PAIRS: ReadonlyArray<{ id: string; label: string; fg: keyof BrandKit['colors']; bg: keyof BrandKit['colors']; min: number }> = [
  { id: 'text-background', label: 'Text on background', fg: 'text', bg: 'background', min: 4.5 },
  { id: 'text-surface', label: 'Text on surface', fg: 'text', bg: 'surface', min: 4.5 },
  { id: 'accent-background', label: 'Accent on background', fg: 'accent', bg: 'background', min: 3 },
  { id: 'background-accent', label: 'Pill name tag text on accent', fg: 'background', bg: 'accent', min: 3 },
  { id: 'primary-surface', label: 'Primary on surface', fg: 'primary', bg: 'surface', min: 3 },
];

/** Every pair Cue draws, with its ratio and whether it passes. */
export function brandContrast(colors: BrandKit['colors']): ContrastPair[] {
  return PAIRS.map((p) => {
    const ratio = contrastRatio(colors[p.fg], colors[p.bg]);
    return { id: p.id, label: p.label, ratio, min: p.min, ok: ratio >= p.min };
  });
}
