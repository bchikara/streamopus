/**
 * Show pack art (docs/THEME_PACKS.md): the procedural pieces Cue's own packs
 * draw with. A pack never ships code; a scene names a piece by id and the
 * renderer (frontend components/stage/packArt) draws it from the brand's
 * colours, so the art recolours with the brand like every other layer.
 * Mirrors frontend lib/packs/art.ts. Unknown ids are dropped on save.
 */

/** Pieces drawn by an `art` widget layer. */
export const ART_IDS = ['neonVice.sky', 'neonVice.frame', 'neonVice.sign', 'neonVice.bar'] as const;
/** Procedural stingers a stinger transition can play instead of a video. */
export const STINGER_ARTS = ['neonVice.slash'] as const;
/** How the lower third and moment widgets are drawn: Cue's plain look, or a pack's style. */
export const WIDGET_STYLES = ['plain', 'neon'] as const;
/** The sky's time of day, for the full-screen backgrounds. */
export const ART_VARIANTS = ['dusk', 'night'] as const;
