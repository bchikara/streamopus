import type { Brand } from '../stage/brand';
import type { Scene } from '../stage/scene';
import { readLook } from './look';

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

/** The on-air setup's presets: its show pack's, else the generic ones. */
export function showPresets(scenes: Scene[], brand: Brand | null): ShowPresets {
  const pack = readLook(scenes, brand).pack;
  if (!pack) return GENERIC_PRESETS;
  return {
    pack: { id: pack.id, name: pack.name },
    moments: pack.presets.moments.slice(0, MAX),
    lowerThirds: pack.presets.lowerThirds.slice(0, MAX),
    ticker: pack.presets.ticker.slice(0, MAX),
  };
}
