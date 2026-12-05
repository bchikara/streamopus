import { DEFAULT_BRAND, type Brand } from '@/lib/stage/brand';
import type { Layer, Scene } from '@/lib/stage/scene';
import type { ImportedPack, PackVersion } from './imported';
import type { PackSlot, ShowPack } from './types';

/**
 * The pure parts of imported show packs (docs/THEME_PACKS.md 10 and 14), kept
 * apart from the REST calls in lib/packs/imported.ts so the pack registry
 * (lib/packs/built.ts) and the checks load them without the API client:
 * the scenes "Use" makes, the pack as a ShowPack for "Change pack" and the
 * Show panel, its brand, and which version a setup's theme layers use.
 */

export const IMPORT_SLOTS = ['startingSoon', 'live', 'liveNoCam', 'brb', 'ending', 'offline'] as const;
export type ImportSlot = (typeof IMPORT_SLOTS)[number];
export const IMPORT_SLOT_LABEL: Record<ImportSlot, string> = { startingSoon: 'Starting soon', live: 'Live', liveNoCam: 'Live, no camera', brb: 'Be right back', ending: 'Ending', offline: 'Offline' };

export const latestOf = (p: ImportedPack): PackVersion | undefined => p.versions.find((v) => v.id === p.latest) ?? p.versions.find((v) => v.status === 'active');

/** The imported pack and version a setup's theme layers use, and the newer version to update to, if any. */
export function setupImport(scenes: Scene[], packs: ImportedPack[]): { pack: ImportedPack; version: PackVersion; update: PackVersion | null } | null {
  const keys = new Set(scenes.flatMap((s) => s.layers.filter((l) => l.type === 'theme').map((l) => String(l.props.key))));
  if (!keys.size) return null;
  for (const pack of packs) {
    const used = pack.versions.filter((v) => keys.has(v.key)).sort((a, b) => a.seq - b.seq)[0];
    if (!used) continue;
    const latest = latestOf(pack);
    return { pack, version: used, update: latest && latest.seq > used.seq && latest.status === 'active' ? latest : null };
  }
  return null;
}

const BASE: Omit<Layer, 'id' | 'type' | 'name' | 'props'> = { x: 0, y: 0, w: 100, h: 100, rotation: 0, crop: { t: 0, r: 0, b: 0, l: 0 }, opacity: 1, radius: 0, visible: true, locked: false };

function themeLayer(v: PackVersion, slot: ImportSlot, palette: string): Layer {
  const m = v.manifest;
  const overlay = Boolean(m.slots[slot]?.overlay);
  return {
    ...BASE, id: `pack-${slot}`, type: 'theme', name: `${m.name}: ${IMPORT_SLOT_LABEL[slot]}`, locked: true,
    props: { key: v.key, slot, overlay, palette, still: overlay ? '' : (m.fallback?.still ?? ''), loop: overlay ? '' : (m.fallback?.loop ?? ''), background: m.tokens?.ink ?? '#0A0A0A' },
  };
}

/** The live scenes: the game, the host camera in the pack's webcam slot, the pack's overlay on top. */
function liveLayers(v: PackVersion, slot: ImportSlot, palette: string): Layer[] {
  const cam = v.manifest.webcam;
  const out: Layer[] = [{ ...BASE, id: 'game', type: 'display', name: 'Game or screen', props: { fit: 'contain', audio: true } }];
  if (slot === 'live' && cam) {
    out.push({ ...BASE, id: 'host-cam', type: 'person', name: 'Host camera', x: (cam.x / 1920) * 100, y: (cam.y / 1080) * 100, w: (cam.width / 1920) * 100, h: (cam.height / 1080) * 100, props: { bind: 'host', nameTag: false, mirror: false } });
  }
  out.push(themeLayer(v, slot, palette));
  return out;
}

/** One scene per slot the pack has, in run order, with the pack's stinger between them. */
export function importedScenes(v: PackVersion, palette = v.manifest.palettes[0] ?? ''): Scene[] {
  const m = v.manifest;
  const transition: Scene['transition'] = m.stinger ? { type: 'stinger', ms: m.stinger.ms, src: `@pack/${v.key}/${m.stinger.file}`, cutAt: m.stinger.cutAt } : { type: 'fade', ms: 300, src: '', cutAt: 500 };
  return IMPORT_SLOTS.filter((s) => m.slots[s]).map((slot, i) => ({
    id: `pack-${slot}`, name: IMPORT_SLOT_LABEL[slot], hotkey: String(i + 1), transition,
    layers: m.slots[slot]?.overlay ? liveLayers(v, slot, palette) : [themeLayer(v, slot, palette)],
  }));
}

/** Cue's five screens: an imported pack with one of them can be switched to; its scenes are every screen it has (IMPORT_SLOTS, "Live, no camera" too). */
export const IMPORT_LOOK_SLOTS = ['startingSoon', 'live', 'brb', 'ending', 'offline'] as const;
const HEX6 = /^#[0-9a-f]{6}$/i;

/**
 * An imported pack version as a ShowPack, for "Change pack" and the Show
 * panel (docs/THEME_PACKS.md 14 and 15): one scene per screen it has, "Live,
 * no camera" included (the same scenes "Use" makes), each its theme layer
 * (Live with the game and host camera under it), the pack's stinger video or
 * a fade, its presets, and its palettes by name (a palette is the theme
 * layers' `palette` prop; the pack's code draws it). No words. The server
 * builds the same scenes from its stored version (backend
 * utils/packImported.ts) and never uses these. Null for look, builder and
 * packs with none of Cue's five screens.
 */
export function importedPack(v: PackVersion): ShowPack | null {
  const m = v.manifest;
  if (m.look || m.build || !IMPORT_LOOK_SLOTS.some((s) => m.slots[s])) return null;
  const palette = m.palettes[0] ?? '';
  const transition: Scene['transition'] = m.stinger ? { type: 'stinger', ms: m.stinger.ms, src: `@pack/${v.key}/${m.stinger.file}`, cutAt: m.stinger.cutAt } : { type: 'fade', ms: 300, src: '', cutAt: 500 };
  const scenes = () => Object.fromEntries(IMPORT_SLOTS.filter((s) => m.slots[s]).map((slot, i) => [slot, {
    id: `pack-${slot}`, name: IMPORT_SLOT_LABEL[slot], hotkey: String(i + 1), transition,
    layers: m.slots[slot]?.overlay ? liveLayers(v, slot, palette) : [themeLayer(v, slot, palette)],
  }])) as Record<PackSlot, Scene>;
  const t = m.tokens ?? {};
  const pick = (...names: string[]) => names.map((n) => t[n]).find((x) => typeof x === 'string' && HEX6.test(x));
  const brand: Omit<Brand, 'id'> = {
    ...DEFAULT_BRAND, name: m.name, pack: m.id,
    colors: { ...DEFAULT_BRAND.colors, accent: HEX6.test(m.accent) ? m.accent : DEFAULT_BRAND.colors.accent, background: pick('ink', 'bg', 'background', 'night') ?? DEFAULT_BRAND.colors.background, text: pick('paper', 'text', 'fg', 'white') ?? DEFAULT_BRAND.colors.text },
  };
  return {
    id: m.id, name: m.name, version: v.version, mood: 'Imported, runs isolated.', forWho: 'Imported, private to this workspace', category: 'gaming', legal: m.legal,
    brand, palettes: m.palettes.map((p) => ({ id: p, name: p.replace(/-/g, ' '), colors: {} })), scenes, stinger: { src: transition.src, ms: transition.ms, cutAt: transition.cutAt }, transition, fields: [],
    presets: { moments: m.moments ?? [], lowerThirds: m.lowerThirds ?? [], ticker: m.ticker ?? [] }, imported: { key: v.key },
  };
}

/** A brand kit from the pack's accent and named tokens (dark ink for the background, paper for text, when the pack names them). */
export function importedBrand(v: PackVersion): Omit<Brand, 'id'> {
  const t = v.manifest.tokens ?? {};
  const pick = (...names: string[]) => names.map((n) => t[n]).find(Boolean);
  return {
    ...DEFAULT_BRAND, name: v.manifest.name,
    colors: { ...DEFAULT_BRAND.colors, accent: v.manifest.accent, background: pick('ink', 'bg', 'background', 'night') ?? DEFAULT_BRAND.colors.background, text: pick('paper', 'text', 'fg', 'white') ?? DEFAULT_BRAND.colors.text },
  };
}
