import type { Brand } from '../stage/brand';
import type { Layer, Scene } from '../stage/scene';
import { packBrand, packById, packScenes, themePalette, withThemePalette } from './index';
import { packOwned } from './tags';
import { SLOT_LABEL, type PackChoice, type PackSlot, type ShowPack } from './types';

/**
 * A setup's look over a show pack (docs/THEME_PACKS.md section 4), pure.
 * Pattern: Google Slides' "change theme" (the theme's parts are replaced,
 * the content kept) and Figma's component overrides (an edited part is
 * marked, kept through library updates, and can be reset).
 * - Change pack: the old pack's layers (moved ones too) are replaced slot by
 *   slot; the creator's own layers and scenes stay; slots the setup lacks are added.
 * - Update: the same pack at a newer version; a layer the creator moved
 *   (`pack.edited`) or deleted (`scene.pack.removed`) stays as they left it.
 * - Palette, fonts and logo live on the brand kit; words are written into
 *   the pack-owned layers the pack's fields name.
 * The server re-checks that only pack-owned parts changed (backend
 * utils/packLookRules.ts).
 */

export interface EditedLayer { sceneId: string; sceneName: string; layerId: string; layerName: string; key: string }
export interface LookInfo {
  pack?: ShowPack;
  /** The pack id the setup's scenes or brand name, even when Cue no longer ships it. */
  packId?: string;
  /** The oldest pack version among the setup's pack scenes. */
  version?: string;
  /** The palette the brand's colours match, or null when the colours were customised. */
  palette: string | null;
  values: Record<string, string>;
  edited: EditedLayer[];
  removed: number;
  /** A newer version of the same built-in pack. */
  update?: string;
}
export interface LookSummary { restyled: string[]; added: string[]; ownLayers: number; keptEdited: number; replacedEdited: number; untouched: string[] }
export interface LookChange { scenes: Scene[]; brand: Brand; summary: LookSummary }

/** a > b for x.y.z versions. */
export function newerVersion(a: string, b: string): boolean {
  const pa = a.split('.').map(Number);
  const pb = b.split('.').map(Number);
  for (let i = 0; i < 3; i++) if ((pa[i] ?? 0) !== (pb[i] ?? 0)) return (pa[i] ?? 0) > (pb[i] ?? 0);
  return false;
}

const sameColors = (a: Brand['colors'], b: Brand['colors']) => (Object.keys(a) as Array<keyof Brand['colors']>).every((k) => a[k].toLowerCase() === (b[k] ?? '').toLowerCase());

/** The words the creator gave each field, read from the first layer it targets. */
export function fieldValues(pack: ShowPack, scenes: Scene[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const f of pack.fields) {
    out[f.key] = f.value;
    for (const t of f.targets) {
      const layer = scenes.find((s) => s.pack?.slot === t.slot)?.layers.find((l) => l.pack?.key === t.layer);
      const v = layer?.props[t.prop];
      if (typeof v === 'string') { out[f.key] = v; break; }
    }
  }
  return out;
}

/**
 * The words that go with the creator to another pack: only fields both packs
 * have (same key) whose words the creator changed from the old pack's own
 * default. Everything else takes the new pack's own words. Same pack: every
 * word as it stands. Old pack unknown (retired): none. Mirrors backend
 * utils/packRestyle.ts carriedWords.
 */
export function carriedWords(from: ShowPack | undefined, to: ShowPack, scenes: Scene[]): Record<string, string> {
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
 * only those the creator typed (different from the old version's default).
 * Mirrors backend utils/packRestyle.ts updatedWords.
 */
export function updatedWords(from: ShowPack | undefined, to: ShowPack, scenes: Scene[]): Record<string, string> {
  const base = from ?? to;
  const typed = fieldValues(base, scenes);
  const out: Record<string, string> = {};
  for (const f of to.fields) {
    const old = base.fields.find((x) => x.key === f.key);
    if (old && typed[f.key] !== old.value) out[f.key] = typed[f.key];
  }
  return out;
}

export function readLook(scenes: Scene[], brand: Brand | null): LookInfo {
  const tagged = scenes.filter((s) => s.pack);
  // A scene left from a pack the workspace no longer has (removed or turned off) does not decide the setup's pack while another scene's pack is known.
  const packId = (tagged.find((s) => packById(s.pack?.id)) ?? tagged[0])?.pack?.id ?? brand?.pack;
  const pack = packById(packId);
  const versions = tagged.filter((s) => s.pack?.id === packId).map((s) => s.pack!.version);
  const version = versions.reduce<string | undefined>((min, v) => (!min || newerVersion(min, v) ? v : min), undefined);
  // An imported pack's palette is on its theme layers, not the kit's colours.
  const palette = pack?.imported ? themePalette(pack, scenes) ?? null : pack && brand ? pack.palettes.find((p) => sameColors(packBrand(pack, { palette: p.id }).colors, brand.colors))?.id ?? null : null;
  const edited: EditedLayer[] = [];
  for (const s of tagged) for (const l of s.layers) if (l.pack?.edited) edited.push({ sceneId: s.id, sceneName: s.name, layerId: l.id, layerName: l.name, key: l.pack.key });
  return {
    pack, packId, version, palette, edited,
    values: pack ? fieldValues(pack, scenes) : {},
    removed: tagged.reduce((n, s) => n + (s.pack?.removed?.length ?? 0), 0),
    update: pack && version && newerVersion(pack.version, version) ? pack.version : undefined,
  };
}

/** The brand for a pack choice over the current kit: the creator's logo, handles and (same pack) name and fonts stay. */
export function lookBrand(pack: ShowPack, palette: string | undefined, current: Brand | null, fonts?: Brand['fonts']): Brand {
  const samePack = current?.pack === pack.id;
  const b = packBrand(pack, { palette, logo: current?.logo || undefined });
  return { ...b, ...(current?.id ? { id: current.id } : {}), name: samePack && current ? current.name : b.name, handles: current?.handles ?? {}, fonts: fonts ?? (samePack && current ? current.fonts : b.fonts) };
}

/** The pack's fresh layers for a slot, keeping the id a layer of the same key had so on-air switches and animations stay put. */
function incomingLayers(fresh: Scene, old: Scene, skip: Set<string>): Layer[] {
  const ids = new Map(old.layers.filter((l) => l.pack).map((l) => [l.pack!.key, l.id]));
  return fresh.layers.filter((l) => !skip.has(l.pack!.key)).map((l) => (ids.has(l.pack!.key) && packOwned(old.layers.find((x) => x.id === ids.get(l.pack!.key))!) ? { ...l, id: ids.get(l.pack!.key)! } : l));
}

/** The pack's layers take the place of the old replaceable ones (at the first one's depth); everything else keeps its order. */
function mergeLayers(old: Layer[], incoming: Layer[], replaceable: (l: Layer) => boolean): Layer[] {
  const out: Layer[] = [];
  let placed = false;
  for (const l of old) {
    if (replaceable(l)) { if (!placed) { out.push(...incoming); placed = true; } continue; }
    out.push(l);
  }
  return placed ? out : [...incoming, ...out];
}

/**
 * One scene restyled. An update keeps the layers the creator moved and the
 * ones they deleted (detached from updates). A change to another pack
 * replaces every layer of the old pack, moved ones too: the old pack's art has
 * no place in the new look, and keeping a moved sign would draw two signs.
 */
function restyleScene(s: Scene, fresh: Scene, pack: ShowPack, update: boolean, summary: LookSummary): Scene {
  const samePack = s.pack?.id === pack.id;
  const removed = update && samePack ? s.pack?.removed ?? [] : [];
  const edited = s.layers.filter((l) => l.pack?.edited);
  const keptKeys = new Set(samePack ? edited.map((l) => l.pack!.key) : []);
  if (samePack) summary.keptEdited += edited.length; else summary.replacedEdited += edited.length;
  summary.ownLayers += s.layers.filter((l) => !l.pack).length;
  const layers = mergeLayers(s.layers, incomingLayers(fresh, s, new Set([...removed, ...keptKeys])), samePack ? packOwned : (l) => Boolean(l.pack));
  summary.restyled.push(s.name);
  return { ...s, layers, transition: fresh.transition, pack: { id: pack.id, slot: fresh.pack!.slot, version: pack.version, ...(removed.length ? { removed } : {}) } };
}

/**
 * The setup restyled with `pack` (change) or brought to its newer version
 * (update). Scenes not made from a pack are never touched.
 */
export function restyle(scenes: Scene[], brand: Brand | null, pack: ShowPack, choice: PackChoice & { fonts?: Brand['fonts'] }, mode: 'change' | 'update'): LookChange {
  const fresh = packScenes(pack, choice);
  const bySlot = new Map(fresh.map((s) => [s.pack!.slot, s]));
  const used = new Set<string>();
  const summary: LookSummary = { restyled: [], added: [], ownLayers: 0, keptEdited: 0, replacedEdited: 0, untouched: [] };
  const out = scenes.map((s) => {
    const f = s.pack ? bySlot.get(s.pack.slot as PackSlot) : undefined;
    if (!s.pack || !f || (mode === 'update' && s.pack.id !== pack.id)) { summary.untouched.push(s.name); return s; }
    used.add(s.pack.slot);
    return restyleScene(s, f, pack, mode === 'update', summary);
  });
  if (mode === 'change') {
    const keys = new Set(out.map((s) => s.hotkey).filter(Boolean));
    for (const f of fresh) {
      if (used.has(f.pack!.slot)) continue;
      out.push(f.hotkey && keys.has(f.hotkey) ? { ...f, hotkey: '' } : f);
      summary.added.push(SLOT_LABEL[f.pack!.slot as PackSlot] ?? f.name);
    }
  }
  // An update keeps the creator's colours and fonts; a change takes the pack's. An imported pack keeps the palette its screens use, unless another is chosen.
  return { scenes: withThemePalette(out, pack, choice.palette ?? themePalette(pack, scenes)), brand: mode === 'update' && brand ? brand : lookBrand(pack, choice.palette, brand, choice.fonts), summary };
}

/** Words written into the pack-owned layers each field names. */
export function writeFields(scenes: Scene[], pack: ShowPack, values: Record<string, string>): Scene[] {
  return scenes.map((s) => {
    if (s.pack?.id !== pack.id) return s;
    let changed = false;
    const layers = s.layers.map((l) => {
      if (!packOwned(l)) return l;
      const props = { ...l.props };
      for (const f of pack.fields) for (const t of f.targets) {
        if (t.slot !== s.pack!.slot || t.layer !== l.pack!.key || values[f.key] === undefined) continue;
        const v = values[f.key].slice(0, f.max);
        if (props[t.prop] !== v) { props[t.prop] = v; changed = true; }
      }
      return { ...l, props };
    });
    return changed ? { ...s, layers } : s;
  });
}

/** One moved layer back to the pack's own (Figma "Reset"), in its place in the stack. */
export function resetLayer(scenes: Scene[], sceneId: string, layerId: string, values: Record<string, string>): Scene[] {
  return scenes.map((s) => {
    const pack = packById(s.pack?.id);
    if (s.id !== sceneId || !pack || !s.pack) return s;
    const fresh = packScenes(pack, { values }).find((x) => x.pack?.slot === s.pack!.slot);
    const at = s.layers.findIndex((l) => l.id === layerId);
    const key = s.layers[at]?.pack?.key;
    const own = fresh?.layers.find((l) => l.pack?.key === key);
    if (at < 0 || !own) return s;
    const layers = [...s.layers];
    layers[at] = { ...own, id: layerId };
    return { ...s, layers };
  });
}

/** Every layer of the pack a deleted layer stood for, brought back (the opposite of `removed`). */
export function restoreRemoved(scenes: Scene[], values: Record<string, string>): Scene[] {
  return scenes.map((s) => {
    const pack = packById(s.pack?.id);
    if (!pack || !s.pack?.removed?.length) return s;
    const fresh = packScenes(pack, { values }).find((x) => x.pack?.slot === s.pack!.slot);
    const back = fresh?.layers.filter((l) => s.pack!.removed!.includes(l.pack!.key)) ?? [];
    const { removed: _r, ...tag } = s.pack;
    return { ...s, layers: [...back, ...s.layers], pack: tag };
  });
}

const PLACE = ['x', 'y', 'w', 'h', 'rotation'] as const;

/**
 * After an edit in the scene editor: a pack layer that was moved, resized or
 * turned is marked `edited`, and a deleted one is listed in the scene's
 * `removed`, so pack updates leave both alone (owner default, 2026-12-03).
 * Returns the same array when nothing was detached.
 */
export function markDetached(before: Scene[], after: Scene[]): Scene[] {
  let any = false;
  const out = after.map((s) => {
    const was = before.find((b) => b.id === s.id);
    if (!s.pack || !was) return s;
    let changed = false;
    const layers = s.layers.map((l) => {
      const b = was.layers.find((x) => x.id === l.id);
      if (!packOwned(l) || !b || !packOwned(b) || PLACE.every((k) => b[k] === l[k])) return l;
      changed = true;
      return { ...l, pack: { key: l.pack!.key, edited: true } };
    });
    const gone = was.layers.filter((l) => packOwned(l) && !s.layers.some((x) => x.id === l.id)).map((l) => l.pack!.key);
    if (!changed && !gone.length) return s;
    any = true;
    const removed = Array.from(new Set([...(s.pack.removed ?? []), ...gone]));
    return { ...s, layers, pack: { ...s.pack, ...(removed.length ? { removed } : {}) } };
  });
  return any ? out : after;
}

/** The last line of the review. An imported pack's screens draw themselves (its palette is a name its own code reads), so it never says its colours and fonts replace the creator's. */
export function lookLine(pack: Pick<ShowPack, 'name' | 'imported'>, pal: string | undefined, update: boolean): string {
  if (pack.imported) return update ? 'The palette you use, your logo and handles stay.' : `${pack.name}'s own screens draw the look${pal ? ` in its ${pal} palette` : ''}. Cue's name tags and graphics take its colours. Your logo and handles stay.`;
  return update ? 'Your colours, fonts, logo and words stay.' : `Colours and fonts become ${pack.name}${pal ? ` ${pal}` : ''}. Your logo, handles and words stay.`;
}
