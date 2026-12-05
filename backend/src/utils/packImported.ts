import { sanitizeScenes, type Transition } from './sceneSchema';
import { sanitizeBrand } from './brandSchema';
import type { PackManifest as ImportManifest, ImportSlot } from './packManifest';
import type { PackManifest as RestylePack } from './packRestyle';

/**
 * An imported (sandboxed) pack version as a look-change manifest
 * (docs/THEME_PACKS.md 14): "Change pack" in the Look tab and the Show panel
 * restyles a setup with it like with Cue's own packs. The scenes are built
 * here from the version's stored manifest and key, never from the request:
 * one scene per slot the pack has among Cue's five (Starting soon, Live,
 * Be right back, Ending, Offline), each a `theme` layer drawn in the pack
 * frame (Live puts the game and the host camera under it), the pack's video
 * stinger between them, every layer pack-owned, so the look rules
 * (utils/packLookRules.ts) check the result against it.
 *
 * "Live, no camera" (decision 2026-12-05, docs/THEME_PACKS.md 15): it is the
 * pack's own screen, so the manifest has it too. "Use" in the gallery and a
 * change of pack to the pack both make the same scenes (all six it has, in
 * run order), built here. A change to a pack without that screen leaves the
 * scene as it is ("not touched" in the review); a change back restyles it.
 * The pack's palettes are offered: a palette is a `palette` prop on its theme
 * layers, never colours on the kit (the pack's own code draws them).
 * Mirrors frontend lib/packs/importedScenes.ts importedPack; switch.check.mjs
 * compares both.
 */

/** Cue's five screens a pack must have one of to be switched to. */
export const IMPORT_LOOK_SLOTS: readonly ImportSlot[] = ['startingSoon', 'live', 'brb', 'ending', 'offline'];
/** Every screen a setup made from the pack has, in run order. */
export const IMPORT_SCENE_SLOTS: readonly ImportSlot[] = ['startingSoon', 'live', 'liveNoCam', 'brb', 'ending', 'offline'];
const LABEL: Record<string, string> = { startingSoon: 'Starting soon', live: 'Live', liveNoCam: 'Live, no camera', brb: 'Be right back', ending: 'Ending', offline: 'Offline' };
const BASE = { x: 0, y: 0, w: 100, h: 100, rotation: 0, crop: { t: 0, r: 0, b: 0, l: 0 }, opacity: 1, radius: 0, visible: true, locked: false };
const HEX6 = /^#[0-9a-f]{6}$/i;
/** A layer before the scene rules clean it (sanitizeScenes fills the rest). */
type Raw = typeof BASE & { id: string; type: string; name: string; props: Record<string, string | number | boolean> };

/** Code packs with at least one of the five screens can be switched to; look and builder packs go their own way. */
export function switchableImport(m: ImportManifest): boolean {
  return !m.look && !m.build && IMPORT_LOOK_SLOTS.some((s) => m.slots[s]);
}

function themeLayer(m: ImportManifest, key: string, slot: ImportSlot, palette: string): Raw {
  const overlay = Boolean(m.slots[slot]?.overlay);
  return {
    ...BASE, id: `pack-${slot}`, type: 'theme', name: `${m.name}: ${LABEL[slot]}`, locked: true,
    props: { key, slot, overlay, palette, still: overlay ? '' : (m.fallback?.still ?? ''), loop: overlay ? '' : (m.fallback?.loop ?? ''), background: m.tokens?.ink ?? '#0A0A0A' },
  };
}

function slotLayers(m: ImportManifest, key: string, slot: ImportSlot, palette: string): Raw[] {
  if (!m.slots[slot]?.overlay) return [themeLayer(m, key, slot, palette)];
  const cam = m.webcam;
  const out: Raw[] = [{ ...BASE, id: 'game', type: 'display', name: 'Game or screen', props: { fit: 'contain', audio: true } }];
  if (slot === 'live' && cam) {
    out.push({ ...BASE, id: 'host-cam', type: 'person', name: 'Host camera', x: (cam.x / 1920) * 100, y: (cam.y / 1080) * 100, w: (cam.width / 1920) * 100, h: (cam.height / 1080) * 100, props: { bind: 'host', nameTag: false, mirror: false } });
  }
  out.push(themeLayer(m, key, slot, palette));
  return out;
}

/** Each layer pack-owned under its name (`Name#2` for a second), like utils/packBuild.ts tagBuildScene. */
function tagged(m: ImportManifest, slot: ImportSlot, index: number, transition: Transition, layers: Raw[]): Record<string, unknown> {
  const seen = new Map<string, number>();
  const keyed = layers.map((l) => { const n = (seen.get(l.name) ?? 0) + 1; seen.set(l.name, n); return { ...l, pack: { key: n === 1 ? l.name : `${l.name}#${n}` } }; });
  return { id: `pack-${slot}`, name: LABEL[slot], hotkey: String(index + 1), transition, layers: keyed, pack: { id: m.id, slot, version: m.version } };
}

export function importedTransition(m: ImportManifest, key: string): Transition {
  return m.stinger ? { type: 'stinger', ms: m.stinger.ms, src: `@pack/${key}/${m.stinger.file}`, cutAt: m.stinger.cutAt } : { type: 'fade', ms: 300, src: '', cutAt: 500 };
}

/** The version as a restyle manifest, or undefined when it has none of the five screens. */
export function importedRestyleManifest(m: ImportManifest, key: string): RestylePack | undefined {
  if (!switchableImport(m) || !/^[0-9a-f]{32}$/.test(key)) return undefined;
  const palette = m.palettes[0] ?? '';
  const transition = importedTransition(m, key);
  const raw = IMPORT_SCENE_SLOTS.filter((s) => m.slots[s]).map((slot, i) => tagged(m, slot, i, transition, slotLayers(m, key, slot, palette)));
  const scenes = sanitizeScenes(raw);
  if (typeof scenes === 'string') return undefined;
  const t = m.tokens ?? {};
  const pick = (...names: string[]) => names.map((n) => t[n]).find((x) => typeof x === 'string' && HEX6.test(x));
  const brand = sanitizeBrand({
    name: m.name, pack: m.id,
    colors: { accent: HEX6.test(m.accent) ? m.accent : '#C7F000', primary: '#FFFFFF', background: pick('ink', 'bg', 'background', 'night') ?? '#121316', surface: '#2B2E33', text: pick('paper', 'text', 'fg', 'white') ?? '#FFFFFF' },
  });
  const palettes = m.palettes.map((p) => ({ id: p, name: p, colors: {} }));
  return { id: m.id, name: m.name, version: m.version, brand, palettes, fields: [], scenes, themePalettes: true };
}
