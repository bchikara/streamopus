import data from './showPacks.generated.json';
import { COLOR_TOKENS, FONTS, type BrandKit, type ColorToken } from './brandSchema';
import { STINGER_ARTS, WIDGET_STYLES } from './packArt';
import { BUILD_SLOTS, type BuildPresets, type BuildSlot, type FieldAsk } from './packBuild';

/**
 * What the theme builder's "Save as pack" sends (docs/THEME_PACKS.md 13), read
 * as the creator's choices only: a name, which setup scene fills each slot,
 * the stinger (one of Cue's drawn ones, or a video file address), the
 * lower-third and moment style, colours, fonts, palettes, which layers'
 * words a setup may change, and the Show panel presets. Scenes are never
 * taken from the request: the server reads them from the saved setup. The
 * import of a builder pack reads its `build` section with the same reader.
 * Pure; checked by utils/__checks__/pack-build.check.ts.
 */

export type StingerAsk = { art: string; ms: number; cutAt: number } | { src: string; ms: number; cutAt: number };
export interface BuildAsk {
  name: string; mood: string; category: 'gaming' | 'talk'; base: string; style: string;
  stinger: StingerAsk;
  slots: Partial<Record<BuildSlot, string>>;
  colors: Partial<Record<ColorToken, string>>;
  fonts: Partial<BrandKit['fonts']>;
  palettes: Array<{ name: string; colors: Record<string, unknown> }>;
  fields: FieldAsk[];
  presets: BuildPresets;
  /** A pack made in the builder before: this save is its next version. */
  packId: string | null;
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
export const cleanText = (v: unknown, max: number): string => (typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f<>]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max) : '');
const list = <T>(v: unknown, max: number, each: (x: unknown) => T | null): T[] => (Array.isArray(v) ? v.slice(0, max).map(each).filter((x): x is T => x !== null) : []);
const clamp = (v: unknown, min: number, max: number, d: number): number => (typeof v === 'number' && Number.isFinite(v) ? Math.round(Math.min(max, Math.max(min, v))) : d);

/** Cue's own stingers and the length and cut point each pack draws them with. */
const STINGER_TIMING = new Map((data as unknown as { packs: Array<{ stinger: { art: string; ms: number; cutAt: number } }> }).packs.map((p) => [p.stinger.art, p.stinger]));
export const stingerTiming = (art: string): { ms: number; cutAt: number } => STINGER_TIMING.get(art) ?? { ms: 1200, cutAt: 600 };
/** Ids of Cue's built-in packs: a builder pack may never take one. */
export const BUILTIN_IDS: ReadonlySet<string> = new Set((data as unknown as { packs: Array<{ id: string }> }).packs.map((p) => p.id));

function readStinger(v: unknown): StingerAsk | string {
  const s = isObj(v) ? v : {};
  if (typeof s.art === 'string') {
    if (!(STINGER_ARTS as readonly string[]).includes(s.art)) return 'Pick one of Cue\'s stingers or upload a video.';
    return { art: s.art, ...stingerTiming(s.art) };
  }
  if (typeof s.src === 'string' && s.src) {
    const ms = clamp(s.ms, 300, 5000, 1200);
    return { src: s.src.slice(0, 300), ms, cutAt: clamp(s.cutAt, 0, ms, Math.round(ms / 2)) };
  }
  return 'Pick a stinger for the pack.';
}

function readField(v: unknown): FieldAsk | null {
  if (!isObj(v) || typeof v.key !== 'string' || !/^[\w-]{1,40}$/.test(v.key)) return null;
  const label = cleanText(v.label, 60);
  const targets = list(v.targets, 8, (t) => (isObj(t) && typeof t.slot === 'string' && typeof t.layer === 'string' && typeof t.prop === 'string'
    ? { slot: t.slot.slice(0, 20), layer: t.layer.slice(0, 64), prop: t.prop.slice(0, 20) } : null));
  return label && targets.length ? { key: v.key, label, max: clamp(v.max, 10, 200, 80), targets } : null;
}

export function readPresets(v: unknown): BuildPresets {
  const p = isObj(v) ? v : {};
  return {
    lowerThirds: list(p.lowerThirds, 20, (l) => (isObj(l) && cleanText(l.title, 80) ? { title: cleanText(l.title, 80), subtitle: cleanText(l.subtitle, 120) } : null)),
    moments: list(p.moments, 20, (m) => cleanText(m, 40) || null),
    ticker: list(p.ticker, 20, (m) => cleanText(m, 200) || null),
  };
}

function readSlots(v: unknown): Partial<Record<BuildSlot, string>> {
  const out: Partial<Record<BuildSlot, string>> = {};
  if (isObj(v)) for (const s of BUILD_SLOTS) if (typeof v[s] === 'string' && /^[\w-]{1,40}$/.test(String(v[s]))) out[s] = String(v[s]);
  return out;
}

function readLook(b: Record<string, unknown>): Pick<BuildAsk, 'colors' | 'fonts' | 'palettes'> {
  const colors: BuildAsk['colors'] = {};
  if (isObj(b.colors)) for (const t of COLOR_TOKENS) { const c = b.colors[t]; if (typeof c === 'string' && /^#[0-9a-f]{6}$/i.test(c)) colors[t] = c; }
  const fonts: BuildAsk['fonts'] = {};
  if (isObj(b.fonts)) for (const k of ['heading', 'body'] as const) { const f = b.fonts[k]; if ((FONTS as readonly string[]).includes(String(f))) fonts[k] = String(f); }
  const palettes = list(b.palettes, 6, (p) => (isObj(p) && cleanText(p.name, 30) && isObj(p.colors) ? { name: cleanText(p.name, 30), colors: p.colors } : null)).filter((p) => p.name.toLowerCase() !== 'main');
  return { colors, fonts, palettes };
}

/** The builder's request, or why it cannot be saved (one line). */
export function readBuildAsk(body: unknown): BuildAsk | string {
  const b = isObj(body) ? body : {};
  const name = cleanText(b.name, 60);
  if (!name) return 'Give the pack a name.';
  const stinger = readStinger(b.stinger);
  if (typeof stinger === 'string') return stinger;
  const style = (WIDGET_STYLES as readonly string[]).includes(String(b.style)) ? String(b.style) : 'plain';
  const packId = typeof b.packId === 'string' && /^[0-9a-f]{24}$/.test(b.packId) ? b.packId : null;
  return {
    name, mood: cleanText(b.mood, 140), category: b.category === 'talk' ? 'talk' : 'gaming', base: typeof b.base === 'string' && BUILTIN_IDS.has(b.base) ? b.base : '',
    style, stinger, slots: readSlots(b.slots), ...readLook(b), fields: list(b.fields, 12, readField), presets: readPresets(b.presets), packId,
  };
}

/** A pack id from a name: lowercase words and dashes, never one of Cue's own packs. */
export function slugFor(name: string, taken: ReadonlySet<string>): string {
  const root = `my-${name.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 30) || 'pack'}`;
  for (let n = 1; n < 200; n++) {
    const slug = n === 1 ? root : `${root}-${n}`;
    if (!BUILTIN_IDS.has(slug) && !taken.has(slug)) return slug;
  }
  return `${root}-${Date.now().toString(36)}`.slice(0, 40);
}
