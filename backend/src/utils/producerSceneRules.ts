import type { Layer, Scene } from './sceneSchema';

/**
 * What a producer without edit rights on the host's setup may change from the
 * studio's scene editor (security review 2026-12-04): arrange and reword what
 * is already there, never bring anything new in. Judged on the server by
 * diffing the cleaned incoming scenes against the cleaned saved ones; nothing
 * the client says about itself is trusted.
 *
 * Allowed: a layer's position and size (x, y, w, h, and the 9:16 and 1:1
 * placements), whether it shows, the order of layers and scenes, and the
 * words and colours of a layer (text, title, subtitle, colour props). A pack
 * layer moved this way may be marked as changed by the creator
 * (`pack.edited`). Everything else must stay exactly as saved: no new scene
 * or layer, none removed, no new or changed source, link, device, media,
 * embed, filter, sound or transition.
 */

export const PRODUCER_LIMIT_MESSAGE = 'As a producer you can move, resize, show or hide and reword what is in a scene. Adding or changing sources, links or media is for the setup’s owner. Undo that change to keep saving.';

/** Position and size a producer may change (frontend lib/stage/producerLimits.ts mirrors these lists). */
export const LAYOUT_PROPS = ['x', 'y', 'w', 'h'] as const;
/** The words and colours of a layer a producer may change. */
export const WORD_AND_COLOUR_PROPS = ['text', 'title', 'subtitle', 'color', 'accent', 'background', 'textColor', 'stroke'] as const;
const LAYOUT_KEYS = new Set<string>([...LAYOUT_PROPS, 'visible', 'props', 'pack']);
const WORD_KEYS = new Set<string>(WORD_AND_COLOUR_PROPS);
const SCENE_FREE_KEYS = new Set(['layers', 'vertical', 'square']);

const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
const without = (o: Record<string, unknown>, free: Set<string>) => Object.fromEntries(Object.entries(o).filter(([k]) => !free.has(k)).sort(([a], [b]) => a.localeCompare(b)));

function layerAllowed(before: Layer, after: Layer): boolean {
  if (after.type !== before.type) return false;
  if (!same(without({ ...before }, LAYOUT_KEYS), without({ ...after }, LAYOUT_KEYS))) return false;
  if (!same(without(before.props, WORD_KEYS), without(after.props, WORD_KEYS))) return false;
  // Only the creator-changed flag of a pack layer may move; which pack and which piece stay.
  const tag = (l: Layer) => (l.pack ? { ...l.pack, edited: undefined } : null);
  return same(tag(before), tag(after));
}

function sceneAllowed(before: Scene, after: Scene): boolean {
  if (!same(without({ ...before }, SCENE_FREE_KEYS), without({ ...after }, SCENE_FREE_KEYS))) return false;
  if (after.layers.length !== before.layers.length) return false;
  return after.layers.every((l) => {
    const was = before.layers.find((b) => b.id === l.id);
    return Boolean(was) && layerAllowed(was!, l);
  });
}

/** True when every change from `saved` to `incoming` (both cleaned by sanitizeScenes) is one a producer may make. */
export function producerScenesAllowed(saved: Scene[], incoming: Scene[]): boolean {
  if (incoming.length !== saved.length) return false;
  // Ids must stay one-to-one: a second copy of an existing scene or layer is a new one.
  const unique = (ids: string[]) => new Set(ids).size === ids.length;
  if (!unique(incoming.map((s) => s.id)) || !incoming.every((s) => unique(s.layers.map((l) => l.id)))) return false;
  return incoming.every((s) => {
    const was = saved.find((b) => b.id === s.id);
    return Boolean(was) && sceneAllowed(was!, s);
  });
}
