import type { Layer, Scene } from './scene';

/**
 * A scene built around a shared screen, with nothing shared (audit
 * 2026-12-04 #5). Streamlabs and OWN3D themes ship a separate "Just
 * chatting" scene and StreamYard grows the people when no screen is shared;
 * Cue does the second inside one scene: a screen layer marked
 * `empty: 'people'` becomes a people grid in its own frame while it has no
 * picture, and the scene's small camera boxes (and the art frames drawn
 * exactly around them) step aside so nobody shows twice. Pure, so the
 * studio preview, the guest view and the stream renderer all agree.
 */

/** Visible screen-capture layers: the scene's "Screen" or "Game". */
export const screenLayers = (scene: Scene): Layer[] => scene.layers.filter((l) => l.visible && l.type === 'display');

/** Scenes of the setup that show a shared screen. */
export const scenesWithScreen = (live: { scenes: Scene[] }): Scene[] => live.scenes.filter((s) => screenLayers(s).length > 0);

/** The scene expects a screen and falls back to people when none is shared. */
export const expectsShare = (scene: Scene): boolean => screenLayers(scene).some((l) => l.props.empty === 'people');

/** A full-canvas screen hands its people a framed box that leaves the top bar and bottom ticker clear. */
const FULL_FALLBACK = { x: 4, y: 11, w: 92, h: 78 };

const sameBox = (a: Layer, b: Layer) => a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h;

function asGrid(l: Layer): Layer {
  const full = l.x <= 0 && l.y <= 0 && l.w >= 100 && l.h >= 100;
  return {
    ...l, type: 'grid', name: `${l.name} (people)`, ...(full ? FULL_FALLBACK : {}),
    props: { nameTags: true, layout: 'auto', fit: 'fill', edge: false, avoid: true, mirror: false },
  };
}

/**
 * The scene as it should draw now. `shared(layer)` says whether a screen layer has a picture.
 * Unchanged (same object) when every screen is shared or no screen asks for people.
 */
export function withoutShare(scene: Scene, shared: (l: Layer) => boolean): Scene {
  const empty = scene.layers.filter((l) => l.visible && l.type === 'display' && l.props.empty === 'people' && !shared(l));
  if (!empty.length) return scene;
  const people = scene.layers.filter((l) => l.visible && (l.type === 'person' || l.type === 'grid'));
  const framesPeople = (l: Layer) => l.type === 'widget' && /\.frame$/.test(String(l.props.art)) && people.some((p) => sameBox(p, l));
  const firstEmpty = empty[0].id;
  const layers = scene.layers.map((l): Layer => {
    if (l.id === firstEmpty) return asGrid(l);
    if (empty.some((e) => e.id === l.id)) return { ...l, visible: false };
    if (people.includes(l) || framesPeople(l)) return { ...l, visible: false };
    return l;
  });
  return { ...scene, layers };
}
