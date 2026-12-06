/**
 * What a producer without edit rights on the host's setup may change in the
 * studio's scene editor. Mirrors backend utils/producerSceneRules.ts, which
 * judges every save and stays the authority: this list only decides which
 * tools the editor shows, so a producer never reaches one the server refuses
 * (studio leftovers #2). Figma's "can view" and Google Docs' commenter mode
 * hide the tools you cannot use and say why in one line.
 */

/** Layer props a producer may reword or recolour (backend WORD_AND_COLOUR_PROPS). */
export const PRODUCER_WORD_PROPS = ['text', 'title', 'subtitle', 'color', 'accent', 'background', 'textColor', 'stroke'] as const;

/** Colour props among them, edited with a colour field. */
export const PRODUCER_COLOUR_PROPS: ReadonlySet<string> = new Set(['color', 'accent', 'background', 'textColor', 'stroke']);

/** The short reason shown wherever a tool is left out. */
export const LIMITED_REASON = 'Adding, removing or changing sources is for the setup’s owner.';

/** The one line under the editor's bar. */
export const LIMITED_LINE = 'As a producer you can move, resize, show or hide, reorder and reword. Your changes are for this show only; the host’s saved setup stays as it is.';

/** The word and colour props this layer has, in a stable order. */
export function producerFields(props: Record<string, unknown>): Array<{ key: string; value: string; colour: boolean }> {
  return PRODUCER_WORD_PROPS.filter((k) => typeof props[k] === 'string' || typeof props[k] === 'number')
    .map((k) => ({ key: k, value: String(props[k]), colour: PRODUCER_COLOUR_PROPS.has(k) }));
}
