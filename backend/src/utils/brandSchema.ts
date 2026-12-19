/**
 * A brand kit (docs/setups/02 and 05): colours, fonts, name-tag style,
 * webcam frame and logo, shared by every setup that uses it. Scenes refer to
 * it through tokens (`@accent`, `@background`, `@heading`...), so changing
 * the brand recolours every scene, frame, name tag and widget at once.
 * Mirrors frontend lib/stage/brand.ts.
 */

import { normalizeHandles, type SocialHandles } from './socialHandles';
import { WIDGET_STYLES } from './packArt';

export const COLOR_TOKENS = ['accent', 'primary', 'background', 'surface', 'text'] as const;
export type ColorToken = (typeof COLOR_TOKENS)[number];
export const NAME_TAG_STYLES = ['bar', 'pill', 'box', 'minimal'] as const;
/** Google Fonts the renderer can load; kept short so every one renders in egress. */
export const FONTS = ['Inter', 'Manrope', 'Space Grotesk', 'Poppins', 'Montserrat', 'Oswald', 'Bebas Neue', 'Playfair Display', 'DM Serif Display', 'Merriweather'] as const;

export interface BrandKit {
  name: string;
  colors: Record<ColorToken, string>;
  fonts: { heading: string; body: string };
  nameTag: (typeof NAME_TAG_STYLES)[number];
  frame: { radius: number; border: number; color: string };
  logo: string;
  /** The host's social handles (utils/socialHandles.ts), drawn by the Social handles widget. */
  handles: SocialHandles;
  /** How Cue draws lower thirds and moments for this brand: plain, or a show pack's style (utils/packArt.ts). Absent = plain. */
  graphics?: (typeof WIDGET_STYLES)[number];
  /** The show pack this brand was made from (docs/THEME_PACKS.md), so the pack can be switched or reset later. */
  pack?: string;
  /** The logo for dark backgrounds (`logo` is the one for light ones); absent: `logo` everywhere. */
  logoDark?: string;
  /** Brand voice notes the AI writing follows (tone, words to use and avoid); never shown to viewers. */
  voice?: string;
  /** The workspace's own font files (services/brandFonts.ts), usable as `fonts.heading` / `fonts.body` by family name. */
  fontFiles?: BrandFontFile[];
}

/** An uploaded font: its family name and the stored file (content-checked WOFF2, WOFF, TTF or OTF). */
export interface BrandFontFile { family: string; url: string }
export const MAX_FONT_FILES = 6;
export const MAX_VOICE = 1000;
/** A stored brand font's address, the only shape a font file may have. */
export const FONT_URL = /^\/api\/setups\/assets\/f-[0-9a-f-]{36}\.(woff2|woff|ttf|otf)$/;
/** A family name for an uploaded font: letters, digits, spaces and dashes, never one of Cue's own fonts. */
export const FAMILY = /^[A-Za-z0-9][A-Za-z0-9 -]{0,39}$/;
const LOGO = /^\/api\/setups\/assets\/[\w.-]+$/;

export const DEFAULT_BRAND: BrandKit = {
  name: 'Cue',
  colors: { accent: '#C7F000', primary: '#FFFFFF', background: '#121316', surface: '#2B2E33', text: '#FFFFFF' },
  fonts: { heading: 'Inter', body: 'Inter' },
  nameTag: 'bar',
  frame: { radius: 12, border: 0, color: '@accent' },
  logo: '',
  handles: {},
};

const hex = (v: unknown, d: string) => (typeof v === 'string' && /^#[0-9a-f]{3,8}$/i.test(v) ? v : d);
const num = (v: unknown, min: number, max: number, d: number) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : d);
const font = (v: unknown, d: string, own: readonly string[] = []) => ((FONTS as readonly string[]).includes(String(v)) || own.includes(String(v)) ? String(v) : d);

/** Uploaded fonts kept: well-formed, stored by Cue, one per family, Cue's own family names refused. */
export function sanitizeFontFiles(v: unknown): BrandFontFile[] {
  if (!Array.isArray(v)) return [];
  const out: BrandFontFile[] = [];
  for (const raw of v) {
    const f = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
    const family = typeof f.family === 'string' ? f.family.trim().replace(/\s+/g, ' ') : '';
    if (!FAMILY.test(family) || (FONTS as readonly string[]).some((x) => x.toLowerCase() === family.toLowerCase())) continue;
    if (typeof f.url !== 'string' || !FONT_URL.test(f.url) || out.some((x) => x.family.toLowerCase() === family.toLowerCase())) continue;
    out.push({ family, url: f.url });
    if (out.length >= MAX_FONT_FILES) break;
  }
  return out;
}

/** Voice notes as plain text: control characters dropped, at most MAX_VOICE characters. */
export function sanitizeVoice(v: unknown): string {
  return typeof v === 'string' ? v.replace(/[\u0000-\u0008\u000B-\u001F\u007F]/g, '').trim().slice(0, MAX_VOICE) : '';
}
/** A colour field may hold a hex colour or a brand token, optionally with an alpha suffix (`@accent:ee`). */
export const isColorToken = (v: unknown) => typeof v === 'string' && /^@(accent|primary|background|surface|text)(:[0-9a-f]{2})?$/i.test(v);

export function sanitizeBrand(input: unknown): BrandKit {
  const b = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>;
  const c = (b.colors && typeof b.colors === 'object' ? b.colors : {}) as Record<string, unknown>;
  const f = (b.fonts && typeof b.fonts === 'object' ? b.fonts : {}) as Record<string, unknown>;
  const fr = (b.frame && typeof b.frame === 'object' ? b.frame : {}) as Record<string, unknown>;
  const d = DEFAULT_BRAND;
  const logo = typeof b.logo === 'string' && LOGO.test(b.logo) ? b.logo : '';
  const logoDark = typeof b.logoDark === 'string' && LOGO.test(b.logoDark) ? b.logoDark : '';
  const fontFiles = sanitizeFontFiles(b.fontFiles);
  const own = fontFiles.map((x) => x.family);
  const voice = sanitizeVoice(b.voice);
  return {
    name: typeof b.name === 'string' && b.name.trim() ? b.name.trim().slice(0, 60) : 'My brand',
    colors: Object.fromEntries(COLOR_TOKENS.map((k) => [k, hex(c[k], d.colors[k])])) as BrandKit['colors'],
    fonts: { heading: font(f.heading, d.fonts.heading, own), body: font(f.body, d.fonts.body, own) },
    nameTag: (NAME_TAG_STYLES as readonly string[]).includes(String(b.nameTag)) ? (b.nameTag as BrandKit['nameTag']) : d.nameTag,
    frame: { radius: num(fr.radius, 0, 48, d.frame.radius), border: num(fr.border, 0, 12, d.frame.border), color: isColorToken(fr.color) ? String(fr.color) : hex(fr.color, d.frame.color) },
    logo,
    handles: normalizeHandles(b.handles),
    ...(b.graphics !== 'plain' && (WIDGET_STYLES as readonly string[]).includes(String(b.graphics)) ? { graphics: b.graphics as BrandKit['graphics'] } : {}),
    ...(typeof b.pack === 'string' && /^[a-z0-9-]{1,40}$/.test(b.pack) ? { pack: b.pack } : {}),
    ...(logoDark ? { logoDark } : {}),
    ...(voice ? { voice } : {}),
    ...(fontFiles.length ? { fontFiles } : {}),
  };
}

/** The kit as viewers' pages and the stream renderer get it: the voice notes are for Cue's AI writing only. */
export function publicBrand(kit: BrandKit): BrandKit {
  const { voice: _voice, ...rest } = kit;
  return rest;
}
