/**
 * Show pack art (docs/THEME_PACKS.md): the procedural pieces Cue's own packs
 * draw with, by id. Mirrors backend utils/packArt.ts; the renderer for each
 * id lives in components/stage/packArt. A pack's scenes only name these ids,
 * so a pack is data and never ships code. Every pack draws the same four
 * pieces (a full-screen background, a camera frame, a big sign and a slim
 * bar), so ids are `<pack art>.<piece>`.
 */

/** One art set per built-in pack. The first stays first: the server falls back to it. */
export const PACK_ARTS = ['neonVice', 'samuraiDawn', 'inkSteel', 'cleanStudio', 'warmRoom', 'signal'] as const;
export type PackArtName = (typeof PACK_ARTS)[number];
export const ART_PIECES = ['sky', 'frame', 'sign', 'bar'] as const;
export type ArtPiece = (typeof ART_PIECES)[number];
export type ArtId = `${PackArtName}.${ArtPiece}`;
export const ART_IDS: readonly ArtId[] = PACK_ARTS.flatMap((p) => ART_PIECES.map((x): ArtId => `${p}.${x}`));
/** Pieces with no words, so the text-size rule does not apply to them. */
export const isDecorArt = (v: unknown) => /\.(sky|frame)$/.test(String(v));

export const STINGER_ARTS = ['neonVice.slash', 'samuraiDawn.brush', 'inkSteel.panels', 'cleanStudio.wipe', 'warmRoom.iris', 'signal.sweep'] as const;
export type StingerArt = (typeof STINGER_ARTS)[number];
/** How lower thirds and moments are drawn: Cue's plain look, or one pack's style. */
export const WIDGET_STYLES = ['plain', 'neon', 'ink', 'comic', 'clean', 'warm', 'signal'] as const;
export type WidgetStyle = (typeof WIDGET_STYLES)[number];
/** Which art set draws each pack style. */
export const STYLE_ART: Record<Exclude<WidgetStyle, 'plain'>, PackArtName> = { neon: 'neonVice', ink: 'samuraiDawn', comic: 'inkSteel', clean: 'cleanStudio', warm: 'warmRoom', signal: 'signal' };
/** The background's mood: `dusk` is the pack's main light, `night` its quieter, darker one (each pack draws its own). */
export const ART_VARIANTS = ['dusk', 'night'] as const;

export const isArtId = (v: unknown): v is ArtId => (ART_IDS as readonly string[]).includes(String(v));
export const isStingerArt = (v: unknown): v is StingerArt => (STINGER_ARTS as readonly string[]).includes(String(v));
export const isPackArtName = (v: unknown): v is PackArtName => (PACK_ARTS as readonly string[]).includes(String(v));
