import type { Brand, ColorToken } from '../stage/brand';
import { newId, newLayer, type Layer, type Scene } from '../stage/scene';
import { STINGER_ARTS, WIDGET_STYLES, type StingerArt, type WidgetStyle } from './art';
import { PACK_SLOTS, SLOT_LABEL, type PackCategory, type PackSlot, type ShowPack } from './types';

/**
 * The theme builder's pure parts (docs/THEME_PACKS.md 13): which setup scene
 * fills each slot, the words a setup can change, the five blank scenes, the
 * stinger and style choices, and the request "Save as pack" sends. The
 * server reads the request as choices only and takes the scenes from the
 * saved setup (backend utils/packBuildRequest.ts, services/packs/buildPack.ts).
 * Checked by lib/packs/__checks__/builder.check.mjs.
 */

export const STINGER_LABEL: Record<StingerArt, string> = {
  'neonVice.slash': 'Neon slash', 'samuraiDawn.brush': 'Ink brush', 'inkSteel.panels': 'Comic panels',
  'cleanStudio.wipe': 'Clean wipe', 'warmRoom.iris': 'Warm iris', 'signal.sweep': 'Signal sweep',
};
export const STYLE_LABEL: Record<WidgetStyle, string> = { plain: 'Plain', neon: 'Neon', ink: 'Ink', comic: 'Comic', clean: 'Clean', warm: 'Warm', signal: 'Signal' };
export const STINGERS: readonly StingerArt[] = STINGER_ARTS;
export const STYLES: readonly WidgetStyle[] = WIDGET_STYLES;

export type StingerPick = { art: StingerArt } | { src: string; cutAt: number; ms: number };
export interface FieldAsk { key: string; label: string; max: number; targets: Array<{ slot: PackSlot; layer: string; prop: 'title' | 'subtitle' | 'text' }> }
export interface BuildBody {
  setupId: string; packId?: string; name: string; mood: string; category: PackCategory; base: string; style: WidgetStyle;
  stinger: StingerPick; slots: Record<PackSlot, string>;
  colors: Record<ColorToken, string>; fonts: Brand['fonts'];
  palettes: Array<{ name: string; colors: Partial<Record<ColorToken, string>> }>;
  fields: FieldAsk[]; presets: ShowPack['presets'];
}

/** The setup scene each slot uses by default: the one tagged with the slot, else the one with its name, else the next unused one. */
export function defaultSlots(scenes: Scene[]): Record<PackSlot, string> {
  const used = new Set<string>();
  const out = {} as Record<PackSlot, string>;
  const take = (s: Scene | undefined) => { if (s) used.add(s.id); return s?.id ?? ''; };
  for (const slot of PACK_SLOTS) out[slot] = take(scenes.find((s) => s.pack?.slot === slot && !used.has(s.id)) ?? scenes.find((s) => s.name.toLowerCase() === SLOT_LABEL[slot].toLowerCase() && !used.has(s.id)));
  for (const slot of PACK_SLOTS) if (!out[slot]) out[slot] = take(scenes.find((s) => !used.has(s.id)));
  return out;
}

/** The key the server gives each layer when it tags a scene: its name, `Name#2` for a second of the same name (backend utils/packBuild.ts). */
export function layerKeys(scene: Scene): Map<string, string> {
  const seen = new Map<string, number>();
  const out = new Map<string, string>();
  for (const l of scene.layers) {
    const n = (seen.get(l.name) ?? 0) + 1;
    seen.set(l.name, n);
    out.set(l.id, n === 1 ? l.name : `${l.name}#${n}`);
  }
  return out;
}

const WORD_PROPS: Partial<Record<Layer['type'], ReadonlyArray<'title' | 'subtitle' | 'text'>>> = { text: ['text'], widget: ['title', 'subtitle', 'text'] };
const fits = (l: Layer | undefined, prop: string) => Boolean(l && WORD_PROPS[l.type]?.includes(prop as 'text'));

/**
 * The words setups made from the pack can change. From a pack: its own fields,
 * where the layer is still there. Blank: the first line of words on each screen.
 */
export function suggestedFields(base: ShowPack | undefined, scenes: Scene[], slots: Record<PackSlot, string>): FieldAsk[] {
  const byKey = (slot: PackSlot, key: string) => {
    const s = scenes.find((x) => x.id === slots[slot]);
    const keys = s ? layerKeys(s) : new Map<string, string>();
    return s?.layers.find((l) => keys.get(l.id) === key);
  };
  if (base?.fields.length) {
    return base.fields.map((f) => ({ key: f.key, label: f.label, max: f.max, targets: f.targets.filter((t) => fits(byKey(t.slot, t.layer), t.prop)) })).filter((f) => f.targets.length > 0);
  }
  const out: FieldAsk[] = [];
  for (const slot of PACK_SLOTS) {
    const s = scenes.find((x) => x.id === slots[slot]);
    const keys = s ? layerKeys(s) : new Map<string, string>();
    const l = s?.layers.find((x) => x.type === 'text' || (x.type === 'widget' && typeof x.props.title === 'string' && x.props.title !== ''));
    if (l) out.push({ key: `${slot}Line`, label: `${SLOT_LABEL[slot]} words`, max: 80, targets: [{ slot, layer: keys.get(l.id) ?? l.name, prop: l.type === 'text' ? 'text' : 'title' }] });
  }
  return out;
}

/** The layers of a scene whose words a field can name, with the key the server gives them and the prop it writes. */
export function wordLayers(scene: Scene | undefined): Array<{ key: string; name: string; prop: 'title' | 'text' }> {
  if (!scene) return [];
  const keys = layerKeys(scene);
  return scene.layers.filter((l) => fits(l, l.type === 'text' ? 'text' : 'title')).map((l) => ({ key: keys.get(l.id) ?? l.name, name: l.name, prop: l.type === 'text' ? 'text' as const : 'title' as const }));
}

/** A field key from its label (the server takes `[\w-]{1,40}`), never one already used. */
export function fieldKey(label: string, taken: ReadonlyArray<{ key: string }>): string {
  const root = label.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 30) || 'words';
  for (let n = 1; n < 100; n++) { const k = n === 1 ? root : `${root}-${n}`; if (!taken.some((f) => f.key === k)) return k; }
  return `${root}-${taken.length + 1}`;
}

/** The fields with targets that no longer name a layer of the chosen scenes dropped (a screen was given another scene). */
export function liveFields(fields: FieldAsk[], scenes: Scene[], slots: Record<PackSlot, string>): FieldAsk[] {
  return fields.map((f) => ({ ...f, targets: f.targets.filter((t) => wordLayers(scenes.find((s) => s.id === slots[t.slot])).some((w) => w.key === t.layer && w.prop === t.prop)) })).filter((f) => f.targets.length > 0 && f.label.trim());
}

/** The presets as the server keeps them: trimmed, empty lines and untitled lower thirds left out. */
export function cleanPresets(p: ShowPack['presets']): ShowPack['presets'] {
  const line = (x: string) => x.trim();
  return {
    lowerThirds: p.lowerThirds.map((l) => ({ title: l.title.trim(), subtitle: l.subtitle.trim() })).filter((l) => l.title).slice(0, BUILD_LIMITS.presets),
    moments: p.moments.map(line).filter(Boolean).slice(0, BUILD_LIMITS.presets),
    ticker: p.ticker.map(line).filter(Boolean).slice(0, BUILD_LIMITS.presets),
  };
}

/** Limits the server keeps (backend utils/packBuildRequest.ts, packBuild.ts): extra palettes, fields and preset lines. */
export const BUILD_LIMITS = { palettes: 5, fields: 12, presets: 20 } as const;

const DEFAULT_PRESETS: ShowPack['presets'] = { lowerThirds: [{ title: 'Welcome in', subtitle: 'Glad you are here' }], moments: ['No way', 'Clutch', 'Let\'s go'], ticker: ['Follow so you never miss a show'] };

/** What a save starts from: the pack the setup came from (Cue's, or one made here), else plain defaults. */
export function startFrom(base: ShowPack | undefined, brand: Brand): Pick<BuildBody, 'category' | 'style' | 'stinger' | 'palettes' | 'presets' | 'mood'> {
  const stinger: StingerPick = base?.stinger.src ? { src: base.stinger.src, cutAt: base.stinger.cutAt, ms: base.stinger.ms } : { art: base?.stinger.art ?? 'cleanStudio.wipe' };
  return {
    category: base?.category ?? 'talk', style: brand.graphics ?? 'plain', stinger, mood: base?.forWho.startsWith('Made in Cue') ? base.mood : '',
    palettes: (base?.palettes ?? []).slice(1).map((p) => ({ name: p.name, colors: p.colors })),
    presets: base?.presets ?? DEFAULT_PRESETS,
  };
}

const text = (name: string, value: string, at: Partial<Layer>, size: number): Layer => {
  const l = newLayer('text', at);
  return { ...l, name, props: { ...l.props, text: value, size, color: '@text', font: '@heading', align: 'center' } };
};
const backdrop = (): Layer => { const l = newLayer('color', { x: 0, y: 0, w: 100, h: 100 }); return { ...l, name: 'Backdrop', locked: true, props: { ...l.props, color: '@background' } }; };

/** Five plain screens to design from scratch: a backdrop and a line of words each; Live has everyone on stage. */
export function blankScenes(): Scene[] {
  return PACK_SLOTS.map((slot, i) => {
    const layers: Layer[] = [backdrop()];
    if (slot === 'live') { const g = newLayer('grid', { x: 4, y: 6, w: 92, h: 78 }); layers.push({ ...g, name: 'Everyone on stage' }); layers.push(text('Show title', 'Live', { x: 4, y: 87, w: 60, h: 9 }, 2.4)); }
    else layers.push(text('Title', SLOT_LABEL[slot], { x: 10, y: 38, w: 80, h: 20 }, 6));
    return { id: newId(), name: SLOT_LABEL[slot], hotkey: String(i + 1), layers };
  });
}
