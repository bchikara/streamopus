import { sanitizeBrand } from './brandSchema';
import { sanitizeScenes, type Scene } from './sceneSchema';
import { BUILD_SLOTS, assembleBuild, buildBrand, buildPalettes, mediaOf, type BuildSlot, type BuildStinger, type PackBuild } from './packBuild';
import { readBuildAsk } from './packBuildRequest';
import type { PackManifest } from './packManifest';
import type { PackFileKind } from './packFiles';

/**
 * Import of a `.cuepack` that was made in Cue's theme builder
 * (docs/THEME_PACKS.md 13): `pack.json` with `"kind": "build"` and its
 * pictures, videos and sounds under `assets/`. The file is someone's upload,
 * so nothing in it is trusted: its `build` is read with the builder's own
 * reader and rules (utils/packBuild.ts, utils/packBuildRequest.ts), its
 * scenes are cleaned and retagged here, every file address must be one of
 * its own typed media files (written `@self/<path>` in the file and moved to
 * the new version's key here), and a layer a pack may not carry refuses the
 * pack. Export writes the same shape (utils/packExport.ts). Pure.
 */

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const MEDIA: readonly PackFileKind[] = ['image', 'video', 'audio'];

/** The `build` section with its own files' `@self/` addresses moved to this version's key (and nothing else touched). */
function withKey(raw: unknown, key: string): Record<string, unknown> {
  const text = JSON.stringify(raw ?? {}).split('@pack/').join('@pack-not-own/').split('@self/').join(`@pack/${key}/`);
  const v = JSON.parse(text) as unknown;
  return isObj(v) ? v : {};
}

function bySlotOf(scenes: Scene[]): Record<BuildSlot, Scene> | string {
  const out: Partial<Record<BuildSlot, Scene>> = {};
  BUILD_SLOTS.forEach((slot, i) => { const s = scenes.find((x) => x.pack?.slot === slot) ?? scenes[i]; if (s) out[slot] = s; });
  return BUILD_SLOTS.every((s) => out[s]) ? (out as Record<BuildSlot, Scene>) : 'A pack made in Cue needs its five scenes.';
}

function stingerOf(raw: Record<string, unknown>, files: Map<string, PackFileKind>): BuildStinger | string {
  const st = isObj(raw.stinger) ? raw.stinger : {};
  const file = typeof st.file === 'string' ? st.file : '';
  const ask = readBuildAsk({ name: 'x', stinger: file ? { src: file, ms: st.ms, cutAt: st.cutAt } : { art: st.art } });
  if (typeof ask === 'string') return ask;
  if ('art' in ask.stinger) return { art: ask.stinger.art, ms: ask.stinger.ms, cutAt: ask.stinger.cutAt };
  return files.get(file) === 'video' ? { file, ms: ask.stinger.ms, cutAt: ask.stinger.cutAt } : `The stinger ${file} is not a video in the pack.`;
}

/** The checked build of an imported builder pack, ready to store under `key`, or why it is refused. */
export function readBuildImport(raw: unknown, m: PackManifest, files: Array<{ path: string; kind: PackFileKind }>, key: string): PackBuild | string {
  const b = withKey(raw, key);
  const kinds = new Map(files.map((f) => [f.path, f.kind]));
  const scenes = sanitizeScenes(b.scenes);
  if (typeof scenes === 'string') return scenes;
  const bySlot = bySlotOf(scenes);
  if (typeof bySlot === 'string') return bySlot;
  const own = (ref: string) => ref.startsWith(`@pack/${key}/`) && MEDIA.includes(kinds.get(ref.slice(key.length + 7)) ?? 'code');
  const stray = mediaOf(BUILD_SLOTS.map((s) => bySlot[s])).find((r) => !own(r));
  if (stray) return 'A picture or video in this pack is not one of its own files.';
  const stinger = stingerOf(b, kinds);
  if (typeof stinger === 'string') return stinger;
  const ask = readBuildAsk({ name: m.name, mood: b.mood, category: b.category, base: b.base, style: isObj(b.brand) ? b.brand.graphics : 'plain', stinger: { art: 'neonVice.slash' }, palettes: b.palettes, fields: b.fields, presets: { moments: m.moments, lowerThirds: m.lowerThirds, ticker: m.ticker } });
  if (typeof ask === 'string') return ask;
  return assembleBuild({
    slug: m.id, version: m.version, key, bySlot, stinger, base: ask.base, category: ask.category, mood: ask.mood,
    brand: buildBrand(sanitizeBrand(b.brand), { name: m.name, style: ask.style }, m.id),
    palettes: buildPalettes(ask.palettes), fields: ask.fields, presets: ask.presets,
  });
}
