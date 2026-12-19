import { sanitizeScenes, type Layer, type Scene, type Transition } from './sceneSchema';
import { COLOR_TOKENS, sanitizeBrand, type BrandKit, type ColorToken } from './brandSchema';
import type { PackManifest } from './packManifest';
import type { PackManifest as RestylePack, PackField } from './packRestyle';

/**
 * A show pack made in Cue's theme builder (docs/THEME_PACKS.md section 13):
 * the five slot scenes a creator designed in the scene editor, their brand
 * tokens, palettes, words, lower-third and moment style and a stinger, kept
 * as a private workspace pack (contract `cue-build-1`). It carries no code:
 * only Cue's own layer types, Cue's drawn art and stingers, and pictures,
 * videos and sounds stored with the pack and served by the pack origin.
 * Everything here is pure and runs on the server for every save and every
 * import, whatever the browser says: scenes are read from the saved setup
 * (or the imported file), cleaned with the scene rules, refused when they
 * hold anything a pack may not carry, and tagged here, so no request can
 * name its own pack-owned layers. Checked by utils/__checks__/pack-build.check.ts.
 */

export const BUILD_CONTRACT = 'cue-build-1';
export const BUILD_SLOTS = ['startingSoon', 'live', 'brb', 'ending', 'offline'] as const;
export type BuildSlot = (typeof BUILD_SLOTS)[number];
export const BUILD_SLOT_NAME: Record<BuildSlot, string> = { startingSoon: 'Starting soon', live: 'Live', brb: 'Be right back', ending: 'Ending', offline: 'Offline' };
export const BUILD_LEGAL = 'Made in Cue by this workspace. Private to it.';

export interface BuildPalette { id: string; name: string; colors: Partial<Record<ColorToken, string>> }
export interface BuildStinger { art?: string; file?: string; ms: number; cutAt: number }
export interface BuildPresets { lowerThirds: Array<{ title: string; subtitle: string }>; moments: string[]; ticker: string[] }
export interface PackBuild {
  /** The built-in pack it was started from, if any (for the gallery line only). */
  base: string;
  category: 'gaming' | 'talk';
  mood: string;
  brand: BrandKit;
  palettes: BuildPalette[];
  fields: PackField[];
  /** One scene per slot in run order, tagged with the pack, media as `@pack/<this version's key>/assets/...`. */
  scenes: Scene[];
  stinger: BuildStinger;
  presets: BuildPresets;
}

/** Layer types a pack may carry: people, devices, pictures, videos, text, shapes, Cue's widgets and alerts. Never a web page, an imported theme or another scene. */
const ALLOWED = new Set<Layer['type']>(['person', 'grid', 'screen', 'camera', 'display', 'audio', 'desktop', 'image', 'slideshow', 'video', 'text', 'color', 'widget', 'alerts']);
const REFUSED: Partial<Record<Layer['type'], string>> = { web: 'a web page', theme: 'an imported theme screen', scene: 'a scene source' };

/** Why this scene cannot go in a pack, in one line, or null. */
export function buildSceneProblem(s: Scene): string | null {
  for (const l of s.layers) {
    if (!ALLOWED.has(l.type)) return `"${l.name}" in "${s.name}" is ${REFUSED[l.type] ?? 'a source'}, which a show pack cannot carry. Remove it first.`;
    if (l.type === 'widget' && l.props.kind === 'custom') return `"${l.name}" in "${s.name}" is a custom HTML widget, which a show pack cannot carry. Remove it first.`;
  }
  return null;
}

/** Props that hold a file address (pictures, videos, slides, alert sounds). */
export const isMediaProp = (key: string): boolean => key === 'src' || key === 'srcs' || /Sound$/.test(key);
const split = (key: string, v: string): string[] => (key === 'srcs' ? v.split('|') : [v]);

/** Every file address the scenes use (the brand logo token aside). */
export function mediaOf(scenes: Scene[], extra: string[] = []): string[] {
  const out = new Set<string>(extra.filter(Boolean));
  for (const s of scenes) for (const l of s.layers) for (const [k, v] of Object.entries(l.props)) {
    if (!isMediaProp(k) || typeof v !== 'string') continue;
    for (const ref of split(k, v)) if (ref && ref !== '@logo') out.add(ref);
  }
  return [...out];
}

/** The scenes with every file address replaced through `map`; an address not in it is dropped. */
export function rewriteMedia(scenes: Scene[], map: Map<string, string>): Scene[] {
  const swap = (ref: string) => (ref === '@logo' ? ref : map.get(ref) ?? '');
  return scenes.map((s) => ({
    ...s,
    layers: s.layers.map((l) => {
      const props = { ...l.props };
      for (const [k, v] of Object.entries(props)) if (isMediaProp(k) && typeof v === 'string') props[k] = split(k, v).map(swap).filter(Boolean).join('|');
      return { ...l, props };
    }),
  }));
}

/** What a pack never carries from the person who made it: device names and ids, a bound person's account, custom HTML. */
function plainLayer(l: Layer): Layer {
  const props = { ...l.props };
  for (const k of ['device', 'deviceId', 'audioDevice', 'audioDeviceId']) if (k in props) props[k] = '';
  if (l.type === 'person' && /^user:/.test(String(props.bind))) props.bind = 'host';
  if ('html' in props) props.html = '';
  const { pack: _tag, ...rest } = l;
  return { ...rest, props };
}

/** A scene as the pack's: its slot and version, each layer pack-owned under its name (`Name#2` for a second of the same name). Mirrors frontend lib/packs/tags.ts. */
export function tagBuildScene(slug: string, version: string, slot: BuildSlot, s: Scene, transition: Transition, hotkey: string): Scene {
  const seen = new Map<string, number>();
  const layers = s.layers.map((l): Layer => {
    const n = (seen.get(l.name) ?? 0) + 1;
    seen.set(l.name, n);
    return { ...plainLayer(l), pack: { key: n === 1 ? l.name : `${l.name}#${n}` } };
  });
  const { pack: _p, nested: _n, ...rest } = s;
  return { ...rest, layers, transition, hotkey, pack: { id: slug, slot, version } };
}

/** The transition every slot gets: a drawn stinger by art id, or the pack's own video. */
export function buildTransition(st: BuildStinger, key: string): Transition {
  return st.file ? { type: 'stinger', ms: st.ms, src: `@pack/${key}/${st.file}`, cutAt: st.cutAt } : { type: 'stinger', ms: st.ms, src: '', cutAt: st.cutAt, art: st.art };
}

/** Which props of a layer a field may write: a text layer's text, a widget's title, subtitle or text. */
const FIELD_PROPS: Partial<Record<Layer['type'], ReadonlyArray<PackField['targets'][number]['prop']>>> = { text: ['text'], widget: ['title', 'subtitle', 'text'] };

export interface FieldAsk { key: string; label: string; max?: number; targets: Array<{ slot: string; layer: string; prop: string }> }

/** The words a setup can change: only targets that name a tagged layer and a prop it has; the value is the words in the first target. */
export function buildFields(asked: FieldAsk[], scenes: Scene[]): PackField[] {
  const out: PackField[] = [];
  for (const f of asked.slice(0, 12)) {
    const targets: PackField['targets'] = [];
    let value: string | null = null;
    for (const t of f.targets.slice(0, 8)) {
      const layer = scenes.find((s) => s.pack?.slot === t.slot)?.layers.find((l) => l.pack?.key === t.layer);
      const prop = t.prop as PackField['targets'][number]['prop'];
      if (!layer || !FIELD_PROPS[layer.type]?.includes(prop)) continue;
      targets.push({ slot: t.slot, layer: t.layer, prop });
      if (value === null && typeof layer.props[prop] === 'string') value = String(layer.props[prop]);
    }
    const max = Math.min(200, Math.max(10, Math.round(f.max ?? 80)));
    if (targets.length && !out.some((x) => x.key === f.key)) out.push({ key: f.key, label: f.label, value: (value ?? '').slice(0, max), max, targets });
  }
  return out;
}

/** The pack's brand: the creator's colours, fonts, name tags and frame, the chosen style; never their logo or handles. */
export function buildBrand(current: BrandKit | null, ask: { name: string; colors?: Partial<Record<ColorToken, string>>; fonts?: Partial<BrandKit['fonts']>; style: string }, slug: string): BrandKit {
  const base = current ?? sanitizeBrand({});
  return sanitizeBrand({
    ...base, name: ask.name, logo: '', handles: {}, pack: slug, graphics: ask.style,
    colors: { ...base.colors, ...(ask.colors ?? {}) }, fonts: { ...base.fonts, ...(ask.fonts ?? {}) },
  });
}

/** Palettes: "Main" (the pack's own colours) first, then up to five more, each only valid colours. */
export function buildPalettes(asked: Array<{ name: string; colors: Record<string, unknown> }>): BuildPalette[] {
  const out: BuildPalette[] = [{ id: 'main', name: 'Main', colors: {} }];
  for (const p of asked.slice(0, 5)) {
    const colors: BuildPalette['colors'] = {};
    for (const t of COLOR_TOKENS) { const c = p.colors[t]; if (typeof c === 'string' && /^#[0-9a-f]{6}$/i.test(c)) colors[t] = c; }
    const id = p.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 30) || `palette-${out.length}`;
    if (Object.keys(colors).length && !out.some((x) => x.id === id)) out.push({ id, name: p.name, colors });
  }
  return out;
}

/** Version 1.0.0 for a new pack; each new version moves the minor number. */
export function nextVersion(latest: string | null): string {
  if (!latest) return '1.0.0';
  const [major, minor] = latest.split('.').map((x) => Number(x) || 0);
  return `${major}.${minor + 1}.0`;
}

export interface BuildInput {
  slug: string; version: string; key: string;
  bySlot: Record<BuildSlot, Scene>;
  stinger: BuildStinger;
  base: string; category: 'gaming' | 'talk'; mood: string;
  brand: BrandKit; palettes: BuildPalette[]; fields: FieldAsk[]; presets: BuildPresets;
}

/** The five scenes tagged and cleaned, the fields checked against them, or why not. Media must already point at the pack's own files. */
export function assembleBuild(i: BuildInput): PackBuild | string {
  const transition = buildTransition(i.stinger, i.key);
  const tagged = BUILD_SLOTS.map((slot, n) => tagBuildScene(i.slug, i.version, slot, i.bySlot[slot], transition, String(n + 1)));
  for (const s of tagged) { const p = buildSceneProblem(s); if (p) return p; }
  const scenes = sanitizeScenes(tagged);
  if (typeof scenes === 'string') return scenes;
  return { base: i.base, category: i.category, mood: i.mood, brand: i.brand, palettes: i.palettes, fields: buildFields(i.fields, scenes), scenes, stinger: i.stinger, presets: i.presets };
}

/** The stored manifest of a built pack: the import's shape plus `build` (tokens and presets copied up for the gallery card). */
export function buildManifest(p: { slug: string; name: string; version: string; build: PackBuild }): PackManifest {
  const b = p.build;
  return {
    format: 1, id: p.slug, name: p.name, version: p.version, legal: BUILD_LEGAL, contract: BUILD_CONTRACT,
    accent: b.brand.colors.accent, tokens: { ...b.brand.colors }, palettes: b.palettes.map((x) => x.id), copy: {}, webcam: null, chatSlot: null,
    moments: b.presets.moments, lowerThirds: b.presets.lowerThirds, ticker: b.presets.ticker, css: [], options: {}, slots: {}, stinger: null, fallback: {}, build: b,
  };
}

/** A built pack in the shape the server's restyle uses (utils/packRestyle.ts), so the Look tab's update, palettes and words work on it like on Cue's own packs. */
export function restyleManifest(m: PackManifest): RestylePack | undefined {
  const b = m.contract === BUILD_CONTRACT ? m.build : undefined;
  if (!b) return undefined;
  const scenes = sanitizeScenes(b.scenes);
  if (typeof scenes === 'string') return undefined;
  return { id: m.id, name: m.name, version: m.version, brand: b.brand, palettes: b.palettes, fields: b.fields, scenes };
}
