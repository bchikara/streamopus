import type { Layer, Scene } from './sceneSchema';

/**
 * What an overlay link (OBS / Streamlabs Desktop browser source) may draw:
 * the scene's graphics only. Text, widgets (lower third, ticker, countdown,
 * clock, goal, title), pictures, slideshows, shapes, web overlays and silent
 * video stay; people, the grid, screen shares, cameras, screen capture and
 * every sound source go, and so do full-frame backgrounds (the page must stay
 * transparent so the gamer's own capture shows through). Device ids and the
 * like never leave the server because those layers are dropped here.
 * Mirrors frontend lib/stage/show.ts isOverlay. Pure.
 */

const covers = (l: Pick<Layer, 'x' | 'y' | 'w' | 'h'>): boolean => l.x <= 0.5 && l.y <= 0.5 && l.x + l.w >= 99.5 && l.y + l.h >= 99.5;

export function isGraphicLayer(l: Layer): boolean {
  if (l.type === 'text' || l.type === 'widget' || l.type === 'web') return true;
  if (l.type === 'image' || l.type === 'slideshow' || l.type === 'color') return !covers(l);
  // An imported pack's overlay screen (theme layer, docs/THEME_PACKS.md 5.3) is a transparent graphic; its full-screen ones are backgrounds.
  if (l.type === 'theme') return Boolean(l.props.overlay);
  // A video is a graphic only when it is a picture (not a Sound file) and not a background.
  if (l.type === 'video') return !l.props.sound && !covers(l);
  return false;
}

/** Overlay copies of a layer: videos always muted, nothing on the mixer. */
function quiet(l: Layer): Layer {
  return l.type === 'video' ? { ...l, muted: true, volume: 0, props: { ...l.props, muted: true } } : l;
}

function keepPlacements<T>(map: Record<string, T> | undefined, ids: Set<string>): Record<string, T> | undefined {
  if (!map) return undefined;
  return Object.fromEntries(Object.entries(map).filter(([id]) => ids.has(id)));
}

/**
 * The scene with only its graphics. Scene sources stay (their nested scenes
 * are filtered the same way); a stinger video becomes a fade, since it has
 * sound. A show pack's stinger (`art`) is drawn by Cue with no sound, so it
 * stays, and so does the scene's pack tag: the overlay page plays the new
 * pack's stinger on a pack switch like the stream does (docs/THEME_PACKS.md 11.5).
 */
export function graphicsOnly(scene: Scene, depth = 0): Scene {
  const layers = scene.layers.filter((l) => isGraphicLayer(l) || (l.type === 'scene' && depth < 4)).map(quiet);
  const ids = new Set(layers.map((l) => l.id));
  const t = scene.transition;
  const transition = t?.type === 'stinger' && t.art ? { ...t, src: '' }
    : t?.type === 'stinger' ? { type: 'fade' as const, ms: Math.min(t.ms, 600), src: '', cutAt: t.cutAt } : t;
  const out: Scene = { id: scene.id, name: scene.name, layers };
  if (transition) out.transition = transition;
  if (scene.pack) out.pack = scene.pack;
  if (scene.nested) out.nested = scene.nested.map((n) => graphicsOnly(n, depth + 1));
  const vertical = keepPlacements(scene.vertical, ids);
  const square = keepPlacements(scene.square, ids);
  if (vertical) out.vertical = vertical;
  if (square) out.square = square;
  return out;
}
