/**
 * Show pack art (docs/THEME_PACKS.md): the procedural pieces Cue's own packs
 * draw with. A pack never ships code; a scene names a piece by id and the
 * renderer (frontend components/stage/packArt) draws it from the brand's
 * colours, so the art recolours with the brand like every other layer.
 * Mirrors frontend lib/packs/art.ts. Unknown ids are dropped on save.
 */

/** One art set per built-in pack. The first stays first: unknown ids fall back to it. */
export const PACK_ARTS = ['neonVice', 'samuraiDawn', 'inkSteel', 'cleanStudio', 'warmRoom', 'signal'] as const;
export const ART_PIECES = ['sky', 'frame', 'sign', 'bar'] as const;
/** Pieces drawn by an `art` widget layer: `<pack art>.<piece>`. */
export const ART_IDS: readonly string[] = PACK_ARTS.flatMap((p) => ART_PIECES.map((x) => `${p}.${x}`));
/** Procedural stingers a stinger transition can play instead of a video. */
export const STINGER_ARTS = ['neonVice.slash', 'samuraiDawn.brush', 'inkSteel.panels', 'cleanStudio.wipe', 'warmRoom.iris', 'signal.sweep'] as const;
/** How the lower third and moment widgets are drawn: Cue's plain look, or a pack's style. */
export const WIDGET_STYLES = ['plain', 'neon', 'ink', 'comic', 'clean', 'warm', 'signal'] as const;
/** The background's mood: the pack's main light, or its quieter night one. */
export const ART_VARIANTS = ['dusk', 'night'] as const;
