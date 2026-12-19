import { COLOR_TOKENS, type Brand, type ColorToken } from '../stage/brand';
import type { LookInfo } from './look';
import type { ShowPack } from './types';
import { packBrand } from './index';
import { storedZip } from './zip';

/**
 * A code-free `.cuepack` of a setup's look (docs/THEME_PACKS.md 4.4 and
 * 10.4): one of Cue's own packs plus the creator's palette, colours, fonts
 * and the pack's words, as `pack.json` with `"kind": "look"` and nothing
 * else. Read back by backend utils/packLookFile.ts. It never carries the
 * logo, handles, brand name, ids or any file: a logo is an asset of this
 * workspace, and the pack is meant to be shared. Pure; checked by
 * lib/packs/__checks__/presets.check.mjs.
 */

export interface LookPackJson {
  format: 1; kind: 'look'; id: string; name: string; version: string; legal: string;
  look: { base: string; palette: string; colors: Partial<Record<ColorToken, string>>; fonts: Brand['fonts']; fields: Record<string, string> };
  presets: { moments: string[]; lowerThirds: Array<{ title: string; subtitle: string }>; ticker: string[] };
}

/** The setup's look as a look pack, or null when the setup has no pack of Cue's own. */
export function lookPackJson(info: LookInfo, brand: Brand): LookPackJson | null {
  const pack = info.pack;
  if (!pack) return null;
  // A named palette is enough; colours of the creator's own are written out token by token.
  const base = packBrand(pack, { palette: info.palette ?? undefined }).colors;
  const colors: Partial<Record<ColorToken, string>> = {};
  if (info.palette === null) for (const t of COLOR_TOKENS) if (/^#[0-9a-f]{6}$/i.test(brand.colors[t]) && brand.colors[t].toLowerCase() !== base[t].toLowerCase()) colors[t] = brand.colors[t];
  return {
    format: 1, kind: 'look', id: `${pack.id}-look`.slice(0, 48), name: `${pack.name} look`.slice(0, 60), version: '1.0.0', legal: pack.legal,
    look: { base: pack.id, palette: info.palette ?? '', colors, fonts: { heading: brand.fonts.heading, body: brand.fonts.body }, fields: { ...info.values } },
    presets: { moments: [...pack.presets.moments], lowerThirds: pack.presets.lowerThirds.map((l) => ({ ...l })), ticker: [...pack.presets.ticker] },
  };
}

/** The look pack as a `.cuepack` file. */
export function lookPackZip(json: LookPackJson): Uint8Array {
  return storedZip([{ path: 'pack.json', data: new TextEncoder().encode(JSON.stringify(json, null, 1)) }]);
}

/** The brand a look pack draws its base pack in: the palette, then the creator's own colours and fonts on top. */
export function lookPreviewBrand(base: ShowPack, look: { palette?: string; colors?: Partial<Record<ColorToken, string>>; fonts?: Partial<Brand['fonts']> }): Brand {
  const b = packBrand(base, { palette: look.palette || undefined });
  return { ...b, colors: { ...b.colors, ...(look.colors ?? {}) }, fonts: { ...b.fonts, ...(look.fonts ?? {}) } };
}

/** Saves bytes as a file through a temporary link (the browser's own download, no server round trip). */
export function saveFile(data: Blob, name: string): void {
  const url = URL.createObjectURL(data);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
