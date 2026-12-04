import data from './showPacks.generated.json';
import { COLOR_TOKENS, FONTS, type ColorToken } from './brandSchema';

/**
 * A code-free `.cuepack` (docs/THEME_PACKS.md 4.4 and 10.4): one of Cue's own
 * show packs with a creator's choices on top (palette, colours, fonts and the
 * pack's words), as `pack.json` with `"kind": "look"` and nothing else. Made
 * by the Look tab's export (frontend lib/packs/lookFile.ts). On import it
 * carries no code and no files: applying it builds the scenes from Cue's own
 * manifest, like choosing that pack in the gallery. Pure; checked by
 * utils/__checks__/pack-export.check.ts.
 */

export interface PackLook {
  base: string;
  palette: string;
  colors: Partial<Record<ColorToken, string>>;
  fonts: { heading?: string; body?: string };
  fields: Record<string, string>;
}

/** Only what a look needs from Cue's own packs. Read from the manifest file itself, not utils/packRestyle.ts: that one cleans scenes with utils/sceneSchema.ts, which reaches this file through utils/packManifest.ts (a cycle). */
interface LookBase { id: string; palettes: Array<{ id: string }>; fields: Array<{ key: string; max: number }> }
const BASES: LookBase[] = (data as unknown as { packs: LookBase[] }).packs.map((p) => ({ id: p.id, palettes: p.palettes.map((x) => ({ id: x.id })), fields: p.fields.map((f) => ({ key: f.key, max: f.max })) }));
const lookBase = (id: unknown): LookBase | undefined => BASES.find((p) => p.id === id);

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const clean = (v: unknown, max: number): string => (typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f<>]/g, ' ').trim().slice(0, max) : '');

/** The creator's choices from a look pack's `look`, kept only where they fit the base pack; null when the base is not one of Cue's packs. */
export function readLookChoice(raw: unknown): PackLook | string {
  if (!isObj(raw)) return 'A look pack needs a "look" with the pack it is made from.';
  const base = lookBase(raw.base);
  if (!base) return 'This look is made from a show pack this Cue does not have.';
  const palette = typeof raw.palette === 'string' && base.palettes.some((p) => p.id === raw.palette) ? raw.palette : '';
  const colors: PackLook['colors'] = {};
  if (isObj(raw.colors)) for (const t of COLOR_TOKENS) { const c = raw.colors[t]; if (typeof c === 'string' && /^#[0-9a-f]{6}$/i.test(c)) colors[t] = c; }
  const fonts: PackLook['fonts'] = {};
  if (isObj(raw.fonts)) for (const k of ['heading', 'body'] as const) { const f = raw.fonts[k]; if ((FONTS as readonly string[]).includes(String(f))) fonts[k] = String(f); }
  const fields: Record<string, string> = {};
  if (isObj(raw.fields)) for (const f of base.fields) { const v = clean(raw.fields[f.key], f.max); if (v) fields[f.key] = v; }
  return { base: base.id, palette, colors, fonts, fields };
}

/** Only pack.json: a look pack that carries any other file is refused, so it can never smuggle code. */
export function lookFilesProblem(paths: string[]): string | null {
  const extra = paths.filter((p) => p !== 'pack.json');
  return extra.length ? `A look pack carries only pack.json; ${extra[0]} is not allowed in it.` : null;
}
