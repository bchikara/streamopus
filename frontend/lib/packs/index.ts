import type { Brand } from '../stage/brand';
import type { Scene } from '../stage/scene';
import { NEON_VICE } from './neonVice';
import { SAMURAI_DAWN } from './samuraiDawn';
import { INK_AND_STEEL } from './inkSteel';
import { CLEAN_STUDIO } from './cleanStudio';
import { WARM_ROOM } from './warmRoom';
import { SIGNAL } from './signal';
import { PACK_SLOTS, packTransition, type PackChoice, type PackSlot, type ShowPack } from './types';
import { tagPackScene } from './tags';
import { builtEntry } from './built';

/**
 * Cue's own show packs and the pure steps of applying one
 * (docs/THEME_PACKS.md). Applying never runs pack code: it turns the
 * manifest plus the creator's choices into a brand kit and ordinary scenes.
 */

/** Gallery order: the gaming packs, then the talk packs. */
export const SHOW_PACKS: ShowPack[] = [NEON_VICE, SAMURAI_DAWN, INK_AND_STEEL, CLEAN_STUDIO, WARM_ROOM, SIGNAL];
/** Cue's own pack, or one this workspace made in the theme builder or imported (once loaded, lib/packs/useWorkspacePacks.ts). */
export const packById = (id: string | undefined): ShowPack | undefined => SHOW_PACKS.find((p) => p.id === id) ?? builtEntry(id)?.pack;

/** The pack's brand with the chosen palette, logo and name. */
export function packBrand(pack: ShowPack, choice: PackChoice = {}): Brand {
  const palette = pack.palettes.find((p) => p.id === choice.palette);
  return {
    ...pack.brand,
    name: choice.brandName?.trim().slice(0, 60) || pack.brand.name,
    colors: { ...pack.brand.colors, ...(palette?.colors ?? {}) },
    logo: choice.logo ?? pack.brand.logo,
  };
}

/** Each slot's scene with the creator's words written in and the pack's stinger set, in run order. */
export function packScenes(pack: ShowPack, choice: PackChoice = {}): Scene[] {
  const built = pack.scenes();
  for (const f of pack.fields) {
    const value = (choice.values?.[f.key] ?? f.value).slice(0, f.max);
    for (const t of f.targets) {
      const layer = built[t.slot]?.layers.find((l) => l.name === t.layer);
      if (layer) layer.props = { ...layer.props, [t.prop]: value };
    }
  }
  // Tagged so the setup's Look tab can restyle or update them later (lib/packs/look.ts). An imported pack may lack slots.
  return PACK_SLOTS.filter((slot) => built[slot]).map((slot) => tagPackScene(pack, slot, { ...built[slot], transition: packTransition(pack) }));
}

/** The hero scene for a gallery card. */
export const packHero = (pack: ShowPack, slot: PackSlot = 'startingSoon'): Scene => ({ ...pack.scenes()[slot], transition: packTransition(pack) });
