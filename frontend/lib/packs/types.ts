import type { Brand, ColorToken } from '../stage/brand';
import type { Scene, Transition } from '../stage/scene';
import type { StingerArt } from './art';

/**
 * A show pack (docs/THEME_PACKS.md): one look for a whole show, as data.
 * Brand tokens + a full scene run + a stinger + presets for the Show panel +
 * the few words a creator can change without breaking it. Built-in packs
 * never ship code: their art is named by id (lib/packs/art.ts) and drawn by
 * Cue. Applying a pack makes ordinary setup scenes and a brand kit, so
 * everything stays editable afterwards.
 */

/** The scene run every pack fills (Streamlabs and StreamElements themes ship the same screens). */
export const PACK_SLOTS = ['startingSoon', 'live', 'brb', 'ending', 'offline'] as const;
export type PackSlot = (typeof PACK_SLOTS)[number];
export const SLOT_LABEL: Record<PackSlot, string> = { startingSoon: 'Starting soon', live: 'Live', brb: 'Be right back', ending: 'Ending', offline: 'Offline' };
/** Full-screen slots paint the whole frame; overlay slots sit on top of the show and keep the centre clear. */
export const OVERLAY_SLOTS: readonly PackSlot[] = ['live'];

export type PackCategory = 'gaming' | 'talk';
export const CATEGORY_LABEL: Record<PackCategory, string> = { gaming: 'Gaming', talk: 'Talk and podcasts' };

/** A colour variant of the pack: only the tokens it changes. */
export interface PackPalette { id: string; name: string; colors: Partial<Record<ColorToken, string>> }

/**
 * Words a creator can change in one place (Customise), each written into the
 * layers named in `targets`. Layout, art and motion stay the pack's.
 */
export interface PackField { key: string; label: string; value: string; max: number; targets: Array<{ slot: PackSlot; layer: string; prop: 'title' | 'subtitle' | 'text' }> }

export interface ShowPack {
  /** kebab-case, stable: brands made from the pack remember it. */
  id: string;
  name: string;
  version: string;
  /** One line on the mood, shown in the gallery. */
  mood: string;
  forWho: string;
  /** Who it is made for, for the gallery's filter: game streams, or talk (podcasts, webinars, shows). Talk packs may put people in the Live centre. */
  category: PackCategory;
  /** Statement that the pack uses no third-party names, logos, characters, UI, fonts or music. */
  legal: string;
  brand: Omit<Brand, 'id'>;
  palettes: PackPalette[];
  /** A fresh copy of every slot's scene, in the pack's own brand tokens. */
  scenes: () => Record<PackSlot, Scene>;
  /** One of Cue's drawn stingers (`art`), or, for a pack made in the builder, its own video (`src`, `@pack/<key>/<file>`). */
  stinger: { art?: StingerArt; src?: string; ms: number; cutAt: number };
  presets: { lowerThirds: Array<{ title: string; subtitle: string }>; moments: string[]; ticker: string[] };
  fields: PackField[];
  /** A transition other than the stinger (an imported pack without a stinger video fades). */
  transition?: Transition;
  /**
   * An imported (sandboxed) pack (lib/packs/imported.ts importedPack): its
   * screens are theme layers, it may lack some of the five slots and add
   * "Live, no camera" (`liveNoCam`), its palettes are names its own code
   * draws (the theme layers' `palette` prop, no colours), and it has no words.
   * `key` is the version's key.
   */
  imported?: { key: string };
}

/** A creator's choices on top of a pack: palette, field values, logo. */
export interface PackChoice { palette?: string; values?: Record<string, string>; logo?: string; brandName?: string }

/** The scene transition every slot gets: the pack's stinger. */
export const packTransition = (p: ShowPack): Transition => p.transition ?? ({ type: 'stinger', ms: p.stinger.ms, src: p.stinger.src ?? '', cutAt: p.stinger.cutAt, ...(p.stinger.art ? { art: p.stinger.art } : {}) });
