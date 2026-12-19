import type { Layer, Scene } from './scene';

/**
 * The show packs' stand-in handle (studio roles audit #10). It is a hint for
 * the creator, never something to stream: a handle layer that still holds it,
 * or holds nothing, draws nothing on air (the editor keeps showing it so the
 * creator sees where the handle goes), and the Go live checks say so.
 * Streamlabs' theme install and StreamYard's brand setup ask for the channel
 * name first; Cue lets it be added later but never streams the stand-in.
 */
export const PLACEHOLDER_HANDLE = '@yourchannel';

/** The stand-in itself (any case, spaces around it). */
export const isPlaceholderHandle = (v: unknown): boolean => typeof v === 'string' && v.trim().toLowerCase() === PLACEHOLDER_HANDLE;

/** A handle bar with nothing real in it: empty, or the stand-in. */
export const blankHandle = (v: unknown): boolean => (typeof v !== 'string' || !v.trim() ? true : isPlaceholderHandle(v));

/** A layer that would put the stand-in on air: a pack's handle bar, or a plain text layer holding it. */
function holdsPlaceholder(l: Layer): boolean {
  if (!l.visible) return false;
  if (l.type === 'widget' && typeof l.props.art === 'string' && l.props.art.endsWith('.bar')) return isPlaceholderHandle(l.props.text);
  return l.type === 'text' && isPlaceholderHandle(l.props.text);
}

/** Does any scene of the setup (scenes inside scenes too) still carry the stand-in handle? */
export function scenesHavePlaceholder(scenes: readonly Scene[]): boolean {
  return scenes.some((s) => s.layers.some(holdsPlaceholder) || scenesHavePlaceholder(s.nested ?? []));
}
