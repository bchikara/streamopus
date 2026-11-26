/**
 * How many pixels of the bottom of the layout viewport the on-screen keyboard
 * covers. iOS Safari and Android Chrome (resizes-visual) shrink only the
 * visual viewport when the keyboard opens, so a `position: fixed; bottom: 0`
 * sheet stays under the keyboard. Pinch zoom also shrinks the visual
 * viewport, but by far less than a keyboard, so small differences read as 0.
 */

/** A keyboard is always taller than this; anything smaller is zoom or a toolbar settling. */
export const KEYBOARD_MIN_PX = 80;

export interface VisualViewportLike {
  height: number;
  offsetTop: number;
}

export function keyboardInset(innerHeight: number, vv: VisualViewportLike | null | undefined): number {
  if (!vv || !Number.isFinite(innerHeight) || !Number.isFinite(vv.height)) return 0;
  const covered = innerHeight - vv.height - (Number.isFinite(vv.offsetTop) ? vv.offsetTop : 0);
  return covered > KEYBOARD_MIN_PX ? Math.round(covered) : 0;
}
