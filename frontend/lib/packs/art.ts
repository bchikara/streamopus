/**
 * Show pack art (docs/THEME_PACKS.md): the procedural pieces Cue's own packs
 * draw with, by id. Mirrors backend utils/packArt.ts; the renderer for each
 * id lives in components/stage/packArt. A pack's scenes only name these ids,
 * so a pack is data and never ships code.
 */

export const ART_IDS = ['neonVice.sky', 'neonVice.frame', 'neonVice.sign', 'neonVice.bar'] as const;
export type ArtId = (typeof ART_IDS)[number];
export const STINGER_ARTS = ['neonVice.slash'] as const;
export type StingerArt = (typeof STINGER_ARTS)[number];
export const WIDGET_STYLES = ['plain', 'neon'] as const;
export type WidgetStyle = (typeof WIDGET_STYLES)[number];
export const ART_VARIANTS = ['dusk', 'night'] as const;

export const isArtId = (v: unknown): v is ArtId => (ART_IDS as readonly string[]).includes(String(v));
export const isStingerArt = (v: unknown): v is StingerArt => (STINGER_ARTS as readonly string[]).includes(String(v));
