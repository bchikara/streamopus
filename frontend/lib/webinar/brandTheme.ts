/**
 * The colours and fonts of a branded webinar page (registration, thank-you,
 * replay) from the host's brand kit, with the contrast checked so a brand
 * never makes the page unreadable (WCAG 2.2: 4.5:1 for text, 3:1 for large
 * text and controls). The same function draws the public page and the
 * editor's live preview, so what the host sees is what visitors get, and the
 * editor lists the same warnings (Typeform and Webflow warn on low-contrast
 * theme colours instead of refusing them).
 *
 * - light theme: white page, black text, the brand accent on the main button
 *   and the top band (Livestorm, Zoom Webinars branding).
 * - brand theme: the kit's own background and text colours. If they are too
 *   close, the text switches to black or white, whichever reads, and a
 *   warning says so.
 * - the main button's text is black or white, whichever reads on the accent.
 */

export type PageTheme = 'light' | 'brand';

export interface BrandLook {
  name: string; accent: string; logo: string; background: string; text: string;
  fonts: { heading: string; body: string };
  /** The kit's logo for dark backgrounds ('' = `logo`) and its uploaded fonts (backend services/webinarService.ts brandOf). */
  logoDark?: string;
  fontFiles?: Array<{ family: string; url: string }>;
}

export interface PageColors {
  bg: string; text: string; muted: string; panel: string; line: string; accent: string; onAccent: string;
  /** Plain-words problems for the editor; empty when everything reads. */
  warnings: string[];
}

/** Google Fonts a brand kit may use (backend utils/brandSchema.ts FONTS). */
export const BRAND_FONTS = ['Inter', 'Manrope', 'Space Grotesk', 'Poppins', 'Montserrat', 'Oswald', 'Bebas Neue', 'Playfair Display', 'DM Serif Display', 'Merriweather'] as const;

export const CUE_LOOK: BrandLook = { name: 'Cue', accent: '#C7F000', logo: '', background: '#FFFFFF', text: '#000000', fonts: { heading: 'Inter', body: 'Inter' } };

const HEX = /^#([0-9a-f]{6})$/i;
export const isHex = (v: unknown): v is string => typeof v === 'string' && HEX.test(v);
const hexOr = (v: unknown, d: string): string => (isHex(v) ? v.toUpperCase() : d);

function channels(hex: string): [number, number, number] {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

/** WCAG relative luminance, 0 (black) .. 1 (white). */
export function luminance(hex: string): number {
  const [r, g, b] = channels(hex).map((c) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** WCAG contrast ratio, 1..21. */
export function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

/** Black or white, whichever reads better on `bg`. */
export const inkOn = (bg: string): string => (contrast(bg, '#000000') >= contrast(bg, '#FFFFFF') ? '#000000' : '#FFFFFF');

/** `a` moved `t` (0..1) of the way to `b`. */
export function mix(a: string, b: string, t: number): string {
  const ca = channels(a); const cb = channels(b);
  return `#${ca.map((c, i) => Math.round(c + (cb[i] - c) * t).toString(16).padStart(2, '0')).join('').toUpperCase()}`;
}

const ratio = (n: number): string => `${n.toFixed(1)}:1`;

export function pageColors(look: BrandLook, theme: PageTheme): PageColors {
  const warnings: string[] = [];
  const accent = hexOr(look.accent, CUE_LOOK.accent);
  let bg = '#FFFFFF';
  let text = '#000000';
  if (theme === 'brand') {
    bg = hexOr(look.background, '#FFFFFF');
    const wanted = hexOr(look.text, inkOn(bg));
    const c = contrast(wanted, bg);
    text = c >= 4.5 ? wanted : inkOn(bg);
    if (c < 4.5) warnings.push(`The brand's text and background colours are too close to read (${ratio(c)}, at least 4.5:1 is needed). The page uses ${text === '#000000' ? 'black' : 'white'} text instead.`);
  }
  // Black or white on any colour always reaches at least 4.58:1, so the button text never needs a warning.
  const onAccent = inkOn(accent);
  // Buttons and the form sit on the light sheet under the hero (EventShell), whatever the theme.
  const edge = contrast(accent, '#FFFFFF');
  if (edge < 3) warnings.push(`The accent colour is close to white (${ratio(edge)}). Buttons keep a black outline so they still stand out.`);
  return { bg, text, muted: mix(text, bg, 0.3), panel: mix(bg, text, 0.05), line: text, accent, onAccent, warnings };
}

const fontOk = (f: string): boolean => (BRAND_FONTS as readonly string[]).includes(f);

/** One Google Fonts stylesheet for the kit's heading and body fonts (display=swap, so text shows at once); null when none is valid. */
export function fontsHref(fonts: { heading: string; body: string }): string | null {
  const list = Array.from(new Set([fonts.heading, fonts.body].filter(fontOk)));
  if (!list.length) return null;
  const fam = list.map((f) => `family=${f.replace(/ /g, '+')}:wght@400;600`).join('&');
  return `https://fonts.googleapis.com/css2?${fam}&display=swap`;
}

/** CSS font-family values with a safe fallback. */
export const fontStack = (f: string, own: readonly string[] = []): string => (fontOk(f) || own.includes(f) ? `'${f.replace(/['"\\]/g, '')}', system-ui, sans-serif` : 'system-ui, sans-serif');

/** The logo that reads on this background: the dark-background variant on a dark page, else the main one. */
export const logoFor = (look: Pick<BrandLook, 'logo' | 'logoDark'>, bg: string): string => (look.logoDark && isHex(bg) && luminance(bg) < 0.4 ? look.logoDark : look.logo);
