import type { Layer } from './scene';
import type { SocialHandles } from './handles';
import type { WidgetStyle } from '../packs/art';

/**
 * A brand kit (docs/setups/02 and 05), mirrors backend utils/brandSchema.ts.
 * Scenes refer to it through tokens: colour props can be `@accent`,
 * `@primary`, `@background`, `@surface` or `@text`, and a text layer's font
 * can be `@heading` or `@body`; an image's source can be `@logo`. The renderer resolves them here, so changing
 * the brand recolours every scene, name tag, frame and widget, unlike a
 * Streamlabs theme that needs a hue-shift filter on each source.
 */

export const COLOR_TOKENS = ['accent', 'primary', 'background', 'surface', 'text'] as const;
export type ColorToken = (typeof COLOR_TOKENS)[number];
export type NameTagStyle = 'bar' | 'pill' | 'box' | 'minimal';
export const FONTS = ['Inter', 'Manrope', 'Space Grotesk', 'Poppins', 'Montserrat', 'Oswald', 'Bebas Neue', 'Playfair Display', 'DM Serif Display', 'Merriweather'] as const;

export interface Brand {
  id?: string;
  name: string;
  colors: Record<ColorToken, string>;
  fonts: { heading: string; body: string };
  nameTag: NameTagStyle;
  frame: { radius: number; border: number; color: string };
  logo: string;
  /** The host's social handles (lib/stage/handles.ts), drawn by the Social handles widget. */
  handles?: SocialHandles;
  /** How lower thirds and moments are drawn: plain, or a show pack's style (lib/packs/art.ts). Absent = plain. */
  graphics?: WidgetStyle;
  /** The show pack this brand was made from (docs/THEME_PACKS.md). */
  pack?: string;
  /** The logo for dark backgrounds; '' or absent: `logo` everywhere. */
  logoDark?: string;
  /** Brand voice notes for Cue's AI writing (never on viewers' pages). */
  voice?: string;
  /** The workspace's own font files, usable as heading or body by family name. */
  fontFiles?: BrandFontFile[];
  /** The workspace's default kit: new setups, clips, audiograms and webinar pages start from it. */
  isDefault?: boolean;
  /** WCAG contrast of the pairs Cue draws together (backend utils/brandContrast.ts). */
  contrast?: ContrastPair[];
  /** May the person change this kit (owners and admins; editors for a pack's look). */
  canEdit?: boolean;
}

export interface BrandFontFile { family: string; url: string }
export interface ContrastPair { id: string; label: string; ratio: number; min: number; ok: boolean }

/** @font-face rules for the kit's uploaded fonts; `resolve` turns a stored address into one the page can load. */
export function fontFacesCss(brand: Pick<Brand, 'fontFiles'> | null | undefined, resolve: (src: string) => string = (s) => s): string {
  const safe = (v: string) => v.replace(/["\\<>]/g, '');
  return (brand?.fontFiles ?? [])
    .filter((f) => /^\/api\/setups\/assets\/f-[0-9a-f-]{36}\.(woff2|woff|ttf|otf)$/.test(f.url))
    .map((f) => `@font-face{font-family:"${safe(f.family)}";src:url("${safe(resolve(f.url))}");font-display:swap;}`)
    .join('');
}

export const DEFAULT_BRAND: Brand = {
  name: 'Cue',
  colors: { accent: '#C7F000', primary: '#FFFFFF', background: '#121316', surface: '#2B2E33', text: '#FFFFFF' },
  fonts: { heading: 'Inter', body: 'Inter' },
  nameTag: 'bar',
  frame: { radius: 12, border: 0, color: '@accent' },
  logo: '',
  handles: {},
};

export const TOKEN_LABEL: Record<ColorToken, string> = { accent: 'Accent', primary: 'Primary', background: 'Background', surface: 'Surface', text: 'Text' };

/** A colour prop's real colour: a token looks up the brand (a token with an alpha suffix like `@accent:cc` keeps the alpha). */
export function brandColor(value: string, brand: Brand = DEFAULT_BRAND): string {
  const m = /^@(accent|primary|background|surface|text)(?::([0-9a-f]{2}))?$/i.exec(value);
  if (!m) return value;
  const base = brand.colors[m[1] as ColorToken] ?? DEFAULT_BRAND.colors[m[1] as ColorToken];
  return m[2] && /^#[0-9a-f]{6}$/i.test(base) ? `${base}${m[2]}` : base;
}

/** A font prop's CSS family: `@heading` / `@body` look up the brand; empty means the body font. */
export function brandFont(value: unknown, brand: Brand = DEFAULT_BRAND): string {
  const name = value === '@heading' ? brand.fonts.heading : value === '@body' || !value ? brand.fonts.body : String(value);
  return `'${name}', Inter, system-ui, sans-serif`;
}

/** The layer with every colour token in its props replaced by the brand's colour. */
export function brandLayer(layer: Layer, brand: Brand): Layer {
  let changed = false;
  const props: Layer['props'] = {};
  for (const [k, v] of Object.entries(layer.props)) {
    const r = v === '@logo' ? brand.logo : typeof v === 'string' && v.startsWith('@') && k !== 'font' && k !== 'bind' ? brandColor(v, brand) : v;
    if (r !== v) changed = true;
    props[k] = r;
  }
  return changed ? { ...layer, props } : layer;
}

/**
 * Every font in FONTS (weights 400, 600, 700, 800 where the family has them), served by Cue itself
 * from public/fonts/brand (Google Fonts' own files and unicode ranges; licences in app/fonts/LICENSES.md).
 * One stylesheet for all: a browser downloads a face only when text on the page uses it.
 */
export const BRAND_FONTS_CSS = '/fonts/brand/brand.css';

/** Noto Sans Devanagari and Noto Sans JP (400, 700, 900) for captions in those scripts, from public/fonts/noto. */
export const NOTO_FONTS_CSS = '/fonts/noto/noto.css';
