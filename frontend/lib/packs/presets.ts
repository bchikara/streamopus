import type { Brand } from '../stage/brand';
import type { Scene } from '../stage/scene';
import { readLook } from './look';
import type { ImportedPack, PackVersion } from './imported';
import { setupImport } from './importedScenes';

/**
 * The Show panel's ready-made words (docs/THEME_PACKS.md 8b): on a setup made
 * from a show pack they are the pack's own moments, lower thirds and ticker
 * lines; otherwise Cue's generic ones. They follow the on-air setup, so a
 * pack switch changes them at once for the host and every producer. The
 * look of what they fire (the pack's lower third, moment and ticker style)
 * comes from the brand's `graphics` (components/stage/packArt/PackArt.tsx).
 */

export interface ShowPresets {
  /** The pack the words come from, or null for Cue's generic ones. */
  pack: { id: string; name: string } | null;
  moments: string[];
  lowerThirds: Array<{ title: string; subtitle: string }>;
  ticker: string[];
}

export const GENERIC_PRESETS: ShowPresets = { pack: null, moments: ['Let’s go', 'Big moment', 'Thank you!', 'Welcome in'], lowerThirds: [], ticker: [] };

const MAX = 5;

/** An imported pack's own words from its stored manifest, or null when it has none. */
function importedPresets(pack: ImportedPack, v: PackVersion): ShowPresets | null {
  const m = v.manifest;
  const out = { pack: { id: pack.slug, name: pack.name }, moments: (m.moments ?? []).slice(0, MAX), lowerThirds: (m.lowerThirds ?? []).slice(0, MAX), ticker: (m.ticker ?? []).slice(0, MAX) };
  return out.moments.length || out.lowerThirds.length || out.ticker.length ? out : null;
}

/**
 * The on-air setup's presets: its show pack's (Cue's, one made in the
 * builder, or an imported pack's manifest presets), else the generic ones.
 * `imported` is the session's packs; a setup made from an imported pack in
 * the gallery has no pack tag, so its theme layers' version key finds it.
 */
export function showPresets(scenes: Scene[], brand: Brand | null, imported: ImportedPack[] = []): ShowPresets {
  const pack = readLook(scenes, brand).pack;
  if (!pack) {
    const used = setupImport(scenes, imported);
    return (used && importedPresets(used.pack, used.version)) ?? GENERIC_PRESETS;
  }
  return {
    pack: { id: pack.id, name: pack.name },
    moments: pack.presets.moments.slice(0, MAX),
    lowerThirds: pack.presets.lowerThirds.slice(0, MAX),
    ticker: pack.presets.ticker.slice(0, MAX),
  };
}
