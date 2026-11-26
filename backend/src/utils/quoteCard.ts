import { FONTS } from './brandSchema';
import { luminance } from './audiogram';

/**
 * A quote card's look: one of four layouts in one of four sizes, the brand
 * kit's colours and heading font, the speaker's photo or the show's cover,
 * and the logo. Where everything sits is computed here as pixel boxes (the
 * render draws exactly these; utils/quoteGraph turns them into ffmpeg and
 * libass). Pure; checked by utils/__checks__/quote-text.check.ts.
 *
 * References: Headliner and Descript quote cards, Canva's podcast quote
 * templates, Riverside's share images: a big opening mark or a photo, the
 * line large and left or centred, the name and show small underneath.
 */

export const QUOTE_SIZES = {
  square: { width: 1080, height: 1080, label: 'Square', hint: '1080 x 1080, feeds' },
  portrait: { width: 1080, height: 1350, label: 'Portrait', hint: '1080 x 1350, Instagram' },
  story: { width: 1080, height: 1920, label: 'Story', hint: '1080 x 1920, Stories and Reels' },
  wide: { width: 1200, height: 675, label: 'Wide', hint: '1200 x 675, X and LinkedIn' },
} as const;
export type QuoteSize = keyof typeof QUOTE_SIZES;
export const QUOTE_SIZE_IDS = Object.keys(QUOTE_SIZES) as QuoteSize[];

export const QUOTE_LAYOUTS = ['classic', 'centered', 'split', 'poster'] as const;
export type QuoteLayout = (typeof QUOTE_LAYOUTS)[number];
export const LAYOUT_LABELS: Readonly<Record<QuoteLayout, string>> = { classic: 'Classic', centered: 'Centred', split: 'Split', poster: 'Poster' };

/** The picture on the card: none, the speaker's profile photo, or the show's cover. */
export const QUOTE_PICTURES = ['none', 'speaker', 'cover'] as const;
export type QuotePicture = (typeof QUOTE_PICTURES)[number];

export interface QuoteStyle {
  layout: QuoteLayout;
  size: QuoteSize;
  picture: QuotePicture;
  background: string;
  text: string;
  accent: string;
  /** A brand kit font (utils/brandSchema FONTS). */
  font: string;
  logo: boolean;
}

export const QUOTE_LIME = '#C7F000';
export const DEFAULT_QUOTE_STYLE: QuoteStyle = {
  layout: 'classic', size: 'square', picture: 'none', background: '#0A0A0A', text: '#FFFFFF', accent: QUOTE_LIME, font: 'Inter', logo: false,
};

const HEX = /^#[0-9a-f]{6}$/i;
const pick = <T extends string>(list: readonly T[], v: unknown, d: T): T => ((list as readonly unknown[]).includes(v) ? (v as T) : d);
const color = (v: unknown, d: string): string => (typeof v === 'string' && HEX.test(v) ? v.toUpperCase() : d);

/** A style from whatever was sent, every field checked; `base` fills what is missing or wrong. */
export function sanitizeQuoteStyle(input: unknown, base: QuoteStyle = DEFAULT_QUOTE_STYLE): QuoteStyle {
  const b = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>;
  return {
    layout: pick(QUOTE_LAYOUTS, b.layout, base.layout),
    size: pick(QUOTE_SIZE_IDS, b.size, base.size),
    picture: pick(QUOTE_PICTURES, b.picture, base.picture),
    background: color(b.background, base.background),
    text: color(b.text, base.text),
    accent: color(b.accent, base.accent),
    font: pick(FONTS, b.font, base.font as (typeof FONTS)[number]),
    logo: typeof b.logo === 'boolean' ? b.logo : base.logo,
  };
}

/** Text colour that reads on a background: near black on light, white on dark. */
export const readableOn = (background: string): string => (luminance(background) > 0.45 ? '#0A0A0A' : '#FFFFFF');

/** Average glyph width as a share of the size, per font (bold), for line fitting. */
const CHAR_WIDTH: Readonly<Record<string, number>> = {
  Inter: 0.56, Manrope: 0.56, 'Space Grotesk': 0.56, Poppins: 0.6, Montserrat: 0.62, Oswald: 0.44,
  'Bebas Neue': 0.4, 'Playfair Display': 0.52, 'DM Serif Display': 0.52, Merriweather: 0.6,
};
export const charWidthOf = (font: string): number => CHAR_WIDTH[font] ?? 0.56;
export const QUOTE_LINE_HEIGHT = 1.22;

export interface Box { x: number; y: number; w: number; h: number }
export interface QuoteGeometry {
  width: number; height: number;
  /** The quote's box and how it is aligned inside it. */
  text: Box; align: 'left' | 'center';
  /** Font size range the quote is fitted between. */
  fontMax: number; fontMin: number;
  /** A big opening mark in the accent colour, or null. */
  mark: { x: number; y: number; size: number } | null;
  /** Name and show, top-left (left) or top-centre (center) of this point. */
  byline: { x: number; y: number; size: number; align: 'left' | 'center' };
  /** The picture's box: round (a face) or a filled panel; null when none. */
  picture: (Box & { round: boolean; dim: boolean }) | null;
  /** A filled box in the accent colour, drawn under the text. */
  panel: Box | null;
  /** The logo: its gap from the right edge, its top and height (width follows the file); null when off. */
  logo: { right: number; y: number; h: number } | null;
}

interface Frame { W: number; H: number; m: number; u: number; hasPicture: boolean }

function classic(f: Frame): Omit<QuoteGeometry, 'width' | 'height' | 'logo'> {
  const { W, H, m, u } = f;
  const markSize = Math.round(u * 0.26);
  const photo = f.hasPicture ? Math.round(u * 0.13) : 0;
  const bylineSize = Math.round(u * 0.04);
  const bottom = H - m - Math.max(photo, bylineSize * 2.6);
  const top = m + Math.round(markSize * 0.62);
  return {
    text: { x: m, y: top, w: W - 2 * m, h: bottom - top - m * 0.5 }, align: 'left', fontMax: u * 0.085, fontMin: u * 0.04,
    mark: { x: m - Math.round(u * 0.01), y: m - Math.round(markSize * 0.18), size: markSize },
    byline: { x: m + (photo ? photo + Math.round(u * 0.03) : 0), y: Math.round(H - m - Math.max(photo, bylineSize * 2.6) + Math.max(0, (photo - bylineSize * 2.6) / 2)), size: bylineSize, align: 'left' },
    picture: photo ? { x: m, y: H - m - photo, w: photo, h: photo, round: true, dim: false } : null,
    panel: null,
  };
}

function centered(f: Frame): Omit<QuoteGeometry, 'width' | 'height' | 'logo'> {
  const { W, H, m, u } = f;
  const photo = f.hasPicture ? Math.round(u * 0.2) : 0;
  const bylineSize = Math.round(u * 0.04);
  const top = m + (photo ? photo + Math.round(u * 0.05) : Math.round(u * 0.04));
  const bylineY = H - m - Math.round(bylineSize * 2.6);
  return {
    text: { x: m, y: top, w: W - 2 * m, h: bylineY - top - Math.round(u * 0.05) }, align: 'center', fontMax: u * 0.08, fontMin: u * 0.04,
    mark: null,
    byline: { x: Math.round(W / 2), y: bylineY, size: bylineSize, align: 'center' },
    picture: photo ? { x: Math.round((W - photo) / 2), y: m, w: photo, h: photo, round: true, dim: false } : null,
    panel: { x: Math.round(W / 2 - u * 0.06), y: bylineY - Math.round(u * 0.035), w: Math.round(u * 0.12), h: Math.max(4, Math.round(u * 0.008)) },
  };
}

function split(f: Frame): Omit<QuoteGeometry, 'width' | 'height' | 'logo'> {
  const { W, H, m, u } = f;
  const wide = W > H;
  const side: Box = wide ? { x: 0, y: 0, w: Math.round(W * 0.4), h: H } : { x: 0, y: 0, w: W, h: Math.round(H * 0.4) };
  const rest: Box = wide ? { x: side.w + m, y: m, w: W - side.w - 2 * m, h: H - 2 * m } : { x: m, y: side.h + m, w: W - 2 * m, h: H - side.h - 2 * m };
  const bylineSize = Math.round(u * 0.04);
  const bylineH = Math.round(bylineSize * 2.6);
  return {
    text: { ...rest, h: rest.h - bylineH - Math.round(u * 0.03) }, align: 'left', fontMax: u * 0.075, fontMin: u * 0.035,
    mark: f.hasPicture ? null : { x: side.x + Math.round(side.w / 2 - u * 0.12), y: side.y + Math.round(side.h / 2 - u * 0.2), size: Math.round(u * 0.4) },
    byline: { x: rest.x, y: rest.y + rest.h - bylineH, size: bylineSize, align: 'left' },
    picture: f.hasPicture ? { ...side, round: false, dim: false } : null,
    panel: f.hasPicture ? null : side,
  };
}

function poster(f: Frame): Omit<QuoteGeometry, 'width' | 'height' | 'logo'> {
  const { W, H, m, u } = f;
  const bylineSize = Math.round(u * 0.042);
  const bylineY = H - m - Math.round(bylineSize * 2.6);
  const top = Math.round(H * (W > H ? 0.16 : 0.3));
  return {
    text: { x: m, y: top, w: W - 2 * m, h: bylineY - top - Math.round(u * 0.04) }, align: 'left', fontMax: u * 0.1, fontMin: u * 0.045,
    mark: null,
    byline: { x: m, y: bylineY, size: bylineSize, align: 'left' },
    picture: f.hasPicture ? { x: 0, y: 0, w: W, h: H, round: false, dim: true } : null,
    panel: { x: m, y: top - Math.round(u * 0.05), w: Math.round(u * 0.14), h: Math.max(6, Math.round(u * 0.014)) },
  };
}

const LAYOUTS: Readonly<Record<QuoteLayout, (f: Frame) => Omit<QuoteGeometry, 'width' | 'height' | 'logo'>>> = { classic, centered, split, poster };
const even = (n: number): number => Math.max(2, Math.round(n / 2) * 2);

/** Where everything sits on this card, in pixels. */
export function quoteGeometry(style: Pick<QuoteStyle, 'layout' | 'size'>, has: { picture: boolean; logo: boolean }): QuoteGeometry {
  const { width: W, height: H } = QUOTE_SIZES[style.size];
  const u = Math.min(W, H);
  const m = Math.round(u * 0.08);
  const g = LAYOUTS[style.layout]({ W, H, m, u, hasPicture: has.picture });
  const logoH = even(u * 0.07);
  // Top right on every layout (over a picture too, as a watermark sits).
  const logo = has.logo ? { right: Math.round(m * 0.6), y: Math.round(m * 0.6), h: logoH } : null;
  return { width: W, height: H, ...g, fontMax: Math.round(g.fontMax), fontMin: Math.round(g.fontMin), logo };
}
