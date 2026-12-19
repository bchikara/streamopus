import { randomUUID } from 'crypto';
import data from './showPacks.generated.json';
import { sanitizeScenes, type Layer, type Scene } from './sceneSchema';
import { sanitizeBrand, type BrandKit, type ColorToken } from './brandSchema';
import { packOwned } from './packTags';

/**
 * Show pack restyles computed on the server (docs/THEME_PACKS.md section 11).
 * The browser sends only what the creator chose (pack, palette, words, fonts,
 * colours, logo); the scenes are built here from Cue's own pack manifests
 * (utils/showPacks.generated.json, written from frontend/lib/packs by
 * scripts/packs/export-packs.mjs), so no request can add a layer by calling it
 * pack-owned. Mirrors frontend lib/packs/look.ts (restyle, writeFields,
 * lookBrand), which the browser uses for previews only; the look check
 * compares both on the same inputs.
 */

export interface PackField { key: string; label: string; value: string; max: number; targets: Array<{ slot: string; layer: string; prop: 'title' | 'subtitle' | 'text' }> }
export interface PackManifest {
  id: string; name: string; version: string;
  brand: Omit<BrandKit, 'handles'> & { handles?: BrandKit['handles'] };
  palettes: Array<{ id: string; name: string; colors: Partial<Record<ColorToken, string>> }>;
  fields: PackField[];
  /** Every slot's scene with the pack's default words, tagged, ids are placeholders. */
  scenes: Scene[];
  /** An imported pack (utils/packImported.ts): a palette is the `palette` prop of its theme layers, which its own code draws. */
  themePalettes?: boolean;
}

/** Scenes cleaned with the same rules as any saved scene, so a restyle and the check compare like with like. */
function cleanPack(p: PackManifest): PackManifest {
  const scenes = sanitizeScenes(p.scenes);
  if (typeof scenes === 'string') throw new Error(`Show pack ${p.id} does not pass the scene rules: ${scenes}`);
  return { ...p, scenes };
}
export const PACKS: PackManifest[] = (data as unknown as { packs: PackManifest[] }).packs.map(cleanPack);
export const packManifest = (id: unknown): PackManifest | undefined => PACKS.find((p) => p.id === id);

/** What the creator asked for. `change`: another (or the same) pack; `update`: the same pack's newer version; `tune`: palette, colours, fonts, words or logo. */
export interface LookIntent {
  mode: 'change' | 'update' | 'tune';
  packId: string;
  palette?: string;
  colors?: Partial<Record<ColorToken, string>>;
  fonts?: { heading?: string; body?: string };
  fields?: Record<string, string>;
  logo?: string;
  /** The kit name the creator typed when using a pack (the gallery's "Use"); a new kit only, never from the Show panel. */
  brandName?: string;
}

export interface LookSummary { restyled: string[]; added: string[]; ownLayers: number; keptEdited: number; replacedEdited: number; untouched: string[] }

const newId = () => `l${randomUUID().replace(/-/g, '').slice(0, 20)}`;
const clone = <T>(x: T): T => JSON.parse(JSON.stringify(x)) as T;

/** a > b for x.y.z versions. */
export function newerVersion(a: string, b: string): boolean {
  const pa = a.split('.').map(Number);
  const pb = b.split('.').map(Number);
  for (let i = 0; i < 3; i++) if ((pa[i] ?? 0) !== (pb[i] ?? 0)) return (pa[i] ?? 0) > (pb[i] ?? 0);
  return false;
}

/** The words the creator gave each field, read from the first layer it targets. */
export function fieldValues(pack: PackManifest, scenes: Scene[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const f of pack.fields) {
    out[f.key] = f.value;
    for (const t of f.targets) {
      const v = scenes.find((s) => s.pack?.slot === t.slot)?.layers.find((l) => l.pack?.key === t.layer)?.props[t.prop];
      if (typeof v === 'string') { out[f.key] = v; break; }
    }
  }
  return out;
}

/**
 * The words that go with the creator to another pack: only fields both packs
 * have (same key) whose words the creator changed from the old pack's own
 * default. Everything else takes the new pack's own words, so an untouched
 * "The city wakes up" never shows up in another pack's look. Same pack: every
 * word as it stands. Old pack unknown (retired): none.
 */
export function carriedWords(from: PackManifest | undefined, to: PackManifest, scenes: Scene[]): Record<string, string> {
  if (!from) return {};
  if (from.id === to.id) return fieldValues(to, scenes);
  const typed = fieldValues(from, scenes);
  const out: Record<string, string> = {};
  for (const f of to.fields) {
    const old = from.fields.find((x) => x.key === f.key);
    if (old && typed[f.key] !== old.value) out[f.key] = typed[f.key];
  }
  return out;
}

/**
 * The words that stay through an update to a newer version of the same pack:
 * only words the creator typed (different from the old version's default);
 * words left at the old default take the new version's own, so a pack made
 * in the builder can change its words in a new version. Mirrors frontend
 * lib/packs/look.ts updatedWords.
 */
export function updatedWords(from: PackManifest | undefined, to: PackManifest, scenes: Scene[]): Record<string, string> {
  const typed = fieldValues(from ?? to, scenes);
  const out: Record<string, string> = {};
  for (const f of to.fields) {
    const old = (from ?? to).fields.find((x) => x.key === f.key);
    if (old && typed[f.key] !== old.value) out[f.key] = typed[f.key];
  }
  return out;
}

/** Words written into the pack-owned layers each field names (only those layers, only those props). */
export function writeFields(scenes: Scene[], pack: PackManifest, values: Record<string, string>): Scene[] {
  return scenes.map((s) => {
    if (s.pack?.id !== pack.id) return s;
    let changed = false;
    const layers = s.layers.map((l) => {
      if (!packOwned(l)) return l;
      const props = { ...l.props };
      for (const f of pack.fields) for (const t of f.targets) {
        const v = values[f.key];
        if (t.slot !== s.pack!.slot || t.layer !== l.pack!.key || typeof v !== 'string') continue;
        const text = v.slice(0, f.max);
        if (props[t.prop] !== text) { props[t.prop] = text; changed = true; }
      }
      return { ...l, props };
    });
    return changed ? { ...s, layers } : s;
  });
}

/** The palette an imported pack's theme layers use in these scenes, when it is one of the pack's. */
export function themePalette(pack: PackManifest, scenes: Scene[]): string | undefined {
  if (!pack.themePalettes) return undefined;
  const layer = scenes.filter((s) => s.pack?.id === pack.id).flatMap((s) => s.layers).find((l) => l.type === 'theme' && packOwned(l));
  const p = layer?.props.palette;
  return typeof p === 'string' && pack.palettes.some((x) => x.id === p) ? p : undefined;
}

/** An imported pack's palette written into its own theme layers (only pack-owned ones, only that prop, only one of its palettes). */
export function withThemePalette(scenes: Scene[], pack: PackManifest, palette: string | undefined): Scene[] {
  if (!pack.themePalettes || !palette || !pack.palettes.some((x) => x.id === palette)) return scenes;
  return scenes.map((s) => {
    if (s.pack?.id !== pack.id || !s.layers.some((l) => l.type === 'theme' && packOwned(l) && l.props.palette !== palette)) return s;
    return { ...s, layers: s.layers.map((l) => (l.type === 'theme' && packOwned(l) ? { ...l, props: { ...l.props, palette } } : l)) };
  });
}

/** The pack's scenes with fresh ids and the creator's words. */
export function freshScenes(pack: PackManifest, values: Record<string, string>): Scene[] {
  const scenes = clone(pack.scenes).map((s) => ({ ...s, id: newId(), layers: s.layers.map((l) => ({ ...l, id: newId() })) }));
  return writeFields(scenes, pack, values);
}

function mergeLayers(old: Layer[], incoming: Layer[], replaceable: (l: Layer) => boolean): Layer[] {
  const out: Layer[] = [];
  let placed = false;
  for (const l of old) {
    if (replaceable(l)) { if (!placed) { out.push(...incoming); placed = true; } continue; }
    out.push(l);
  }
  return placed ? out : [...incoming, ...out];
}

function restyleScene(s: Scene, fresh: Scene, pack: PackManifest, update: boolean, summary: LookSummary): Scene {
  const samePack = s.pack?.id === pack.id;
  const removed = update && samePack ? s.pack?.removed ?? [] : [];
  const edited = s.layers.filter((l) => l.pack?.edited);
  const skip = new Set([...removed, ...(samePack ? edited.map((l) => l.pack!.key) : [])]);
  if (samePack) summary.keptEdited += edited.length; else summary.replacedEdited += edited.length;
  summary.ownLayers += s.layers.filter((l) => !l.pack).length;
  // A layer of the same key keeps its id, so on-air switches and animations stay put.
  const ids = new Map(s.layers.filter(packOwned).map((l) => [l.pack!.key, l.id]));
  const incoming = fresh.layers.filter((l) => !skip.has(l.pack!.key)).map((l) => (ids.has(l.pack!.key) ? { ...l, id: ids.get(l.pack!.key)! } : l));
  const layers = mergeLayers(s.layers, incoming, samePack ? packOwned : (l) => Boolean(l.pack));
  summary.restyled.push(s.name);
  return { ...s, layers, transition: fresh.transition, pack: { id: pack.id, slot: fresh.pack!.slot, version: pack.version, ...(removed.length ? { removed } : {}) } };
}

/** The setup restyled with `pack` (change) or brought to its version (update). Scenes not made from a pack are never touched. */
export function restyleScenes(scenes: Scene[], pack: PackManifest, values: Record<string, string>, mode: 'change' | 'update'): { scenes: Scene[]; summary: LookSummary } {
  const fresh = freshScenes(pack, values);
  const bySlot = new Map(fresh.map((s) => [s.pack!.slot, s]));
  const used = new Set<string>();
  const summary: LookSummary = { restyled: [], added: [], ownLayers: 0, keptEdited: 0, replacedEdited: 0, untouched: [] };
  const out = scenes.map((s) => {
    const f = s.pack ? bySlot.get(s.pack.slot) : undefined;
    if (!s.pack || !f || (mode === 'update' && s.pack.id !== pack.id)) { summary.untouched.push(s.name); return s; }
    used.add(s.pack.slot);
    return restyleScene(s, f, pack, mode === 'update', summary);
  });
  if (mode === 'change') {
    const keys = new Set(out.map((s) => s.hotkey).filter(Boolean));
    for (const f of fresh) {
      if (used.has(f.pack!.slot)) continue;
      out.push(f.hotkey && keys.has(f.hotkey) ? { ...f, hotkey: '' } : f);
      summary.added.push(f.name);
    }
  }
  return { scenes: out, summary };
}

/** The pack's brand with a palette (unknown palette: the pack's own colours). */
export function packBrand(pack: PackManifest, palette?: string): BrandKit {
  const p = pack.palettes.find((x) => x.id === palette);
  return sanitizeBrand({ ...clone(pack.brand), colors: { ...pack.brand.colors, ...(p?.colors ?? {}) } });
}

/**
 * The brand kit after the intent. A change takes the pack's colours (the
 * chosen palette), fonts, name tags and frame; the creator's logo and handles
 * stay, and their kit name when the pack is the same. An update changes
 * nothing. A tune changes only what it names. `logo` is ignored when
 * `keepIdentity` (the Show panel).
 */
export function lookBrandKit(pack: PackManifest, intent: LookIntent, current: BrandKit | null, keepIdentity: boolean): BrandKit {
  const samePack = current?.pack === pack.id;
  const logo = !keepIdentity && typeof intent.logo === 'string' ? intent.logo : current?.logo ?? '';
  if (intent.mode === 'update' && current) return current;
  const base = intent.mode === 'tune' && current && samePack ? current : packBrand(pack, intent.palette);
  const colors = { ...base.colors, ...(intent.palette ? packBrand(pack, intent.palette).colors : {}), ...(intent.mode === 'tune' ? intent.colors ?? {} : {}) };
  const fonts = { ...base.fonts, ...(intent.fonts ?? {}) };
  return sanitizeBrand({
    ...base, colors, fonts, logo, handles: current?.handles ?? {}, pack: pack.id,
    name: (!keepIdentity && intent.brandName) || (samePack && current ? current.name : pack.brand.name),
  });
}
