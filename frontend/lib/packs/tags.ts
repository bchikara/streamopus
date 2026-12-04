import type { Layer, Scene } from '../stage/scene';
import type { PackSlot, ShowPack } from './types';

/**
 * Pack tags (docs/THEME_PACKS.md section 4.1): a scene made from a pack
 * remembers its pack, slot and version, and each of its layers is pack-owned
 * under a stable key (its name; `Name#2` for a second layer of the same name).
 * A restyle or an update finds them again by these tags. Mirrors backend
 * utils/packTags.ts.
 */

export function tagPackScene(pack: ShowPack, slot: PackSlot, scene: Scene): Scene {
  const seen = new Map<string, number>();
  const layers = scene.layers.map((l): Layer => {
    const n = (seen.get(l.name) ?? 0) + 1;
    seen.set(l.name, n);
    return { ...l, pack: { key: n === 1 ? l.name : `${l.name}#${n}` } };
  });
  return { ...scene, layers, pack: { id: pack.id, slot, version: pack.version } };
}

/** The pack still owns this layer: tagged and not moved by the creator. */
export const packOwned = (l: Pick<Layer, 'pack'>): boolean => Boolean(l.pack && !l.pack.edited);
