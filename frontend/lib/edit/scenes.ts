import type { Scene } from '../stage/scene';

/**
 * Every scene of every setup in one list. Two setups made from the same
 * template share scene and layer ids, so a repeated id gets the end of its
 * setup's id added (kept within what the server accepts for a scene id), and
 * Scene sources inside that setup are pointed at the renamed scene.
 */
export function mergeScenes(setups: ReadonlyArray<{ id: string; name: string; scenes: Scene[] }>): Scene[] {
  const sceneIds = new Set<string>();
  const layerIds = new Set<string>();
  const unique = (id: string, used: Set<string>, tail: string): string => {
    let next = id;
    for (let n = 0; used.has(next); n++) next = `${id.slice(0, 28)}-${tail}${n || ''}`;
    used.add(next);
    return next;
  };
  return setups.flatMap((s) => {
    const tail = s.id.slice(-8);
    const renamed = new Map(s.scenes.map((scene) => [scene.id, unique(scene.id, sceneIds, tail)]));
    return s.scenes.map((scene) => ({
      ...scene,
      id: renamed.get(scene.id) ?? scene.id,
      name: setups.length > 1 ? `${scene.name} · ${s.name}` : scene.name,
      layers: scene.layers.map((l) => ({ ...l, id: unique(l.id, layerIds, tail), props: l.type === 'scene' && renamed.has(String(l.props.sceneId)) ? { ...l.props, sceneId: renamed.get(String(l.props.sceneId)) ?? '' } : l.props })),
    }));
  });
}
