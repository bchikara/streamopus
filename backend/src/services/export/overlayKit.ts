import Brand from '../../models/Brand';
import Setup from '../../models/Setup';
import { defaultScenes, type Layer, type Scene } from '../../utils/sceneSchema';

/**
 * What the export borrows from the edit owner's Setups to draw added layers
 * exactly as the editor does (frontend components/tape/edit/overlays/kit.ts):
 * the setups in the order GET /api/setups lists them and the brands in the
 * order GET /api/brands does, so the layer page's `kitFrom` picks the same
 * brand (the default setup's, else the first) and the same scene ids.
 */

export interface SetupView { id: string; name: string; isDefault: boolean; scenes: Scene[]; brandId: string | null }
export interface BrandView { id: string; name: string; colors: unknown; fonts: unknown; nameTag: unknown; frame: unknown; logo: string }
export interface OverlayKit { setups: SetupView[]; brands: BrandView[]; scenes: Scene[]; logo: string }

/** Sources that need a live device or the people in the call; the editor leaves them out of Scene sources (scenes/sources.ts LIVE_ONLY). */
const LIVE_ONLY: ReadonlyArray<Layer['type']> = ['camera', 'display', 'desktop', 'audio', 'person', 'grid', 'screen'];
const drawableAfterRecording = (l: Layer) => !LIVE_ONLY.includes(l.type) && !(l.type === 'web' && l.props.widget);

/** Every scene of every setup in one list (frontend lib/edit/scenes.ts `mergeScenes`): a repeated scene id gets its setup's tail. */
export function mergeScenes(setups: SetupView[]): Scene[] {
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
      layers: scene.layers.map((l) => ({ ...l, id: unique(l.id, layerIds, tail), props: l.type === 'scene' && renamed.has(String(l.props.sceneId)) ? { ...l.props, sceneId: renamed.get(String(l.props.sceneId)) ?? '' } : l.props })),
    }));
  });
}

export async function loadOverlayKit(userId: string): Promise<OverlayKit> {
  const [setupRows, brandRows] = await Promise.all([
    Setup.find({ userId }).sort({ isDefault: -1, lastUsedAt: -1, createdAt: -1 }).lean(),
    Brand.find({ userId }).sort({ isDefault: -1, createdAt: 1 }).lean(),
  ]);
  const setups: SetupView[] = setupRows.map((s) => ({
    id: String(s._id), name: s.name, isDefault: s.isDefault,
    scenes: (Array.isArray(s.scenes) && s.scenes.length ? s.scenes : defaultScenes()) as Scene[],
    brandId: s.brandId ? String(s.brandId) : null,
  }));
  const brands: BrandView[] = brandRows.map((b) => ({ id: String(b._id), name: b.name, colors: b.colors, fonts: b.fonts, nameTag: b.nameTag, frame: b.frame, logo: b.logo ?? '' }));
  const main = setups.find((s) => s.isDefault) ?? setups[0];
  const brand = brands.find((b) => b.id === main?.brandId) ?? brands[0];
  const merged = mergeScenes(main ? [main, ...setups.filter((s) => s !== main)] : setups);
  const scenes = merged.map((scene) => ({ ...scene, layers: scene.layers.filter(drawableAfterRecording) }));
  return { setups, brands, scenes, logo: brand?.logo ?? '' };
}

/** Does a Scene source show a video somewhere inside it (not drawn by the export)? */
export function sceneHasVideo(layer: Layer, scenes: Scene[], depth = 0): boolean {
  if (layer.type !== 'scene' || depth >= 3) return false;
  const child = scenes.find((s) => s.id === String(layer.props.sceneId));
  return (child?.layers ?? []).some((l) => l.visible && (l.type === 'video' || sceneHasVideo(l, scenes, depth + 1)));
}
