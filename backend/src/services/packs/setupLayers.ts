import mongoose from 'mongoose';
import type { Scene } from '../../utils/sceneSchema';
import { ShowPackVersion } from '../../models/ShowPack';

/**
 * Imported packs stay private to their workspace (docs/THEME_PACKS.md 1): a
 * setup may only hold theme layers and pack stingers of versions imported
 * into the setup's own workspace. Anything else (a key copied from another
 * workspace, or one that no longer exists) is dropped on save.
 */

const keyOfSrc = (src: string | undefined): string | null => /^@pack\/([0-9a-f]{32})\//.exec(src ?? '')?.[1] ?? null;

function keysIn(scenes: Scene[]): Set<string> {
  const keys = new Set<string>();
  for (const s of scenes) {
    for (const l of s.layers) if (l.type === 'theme' && l.props.key) keys.add(String(l.props.key));
    const k = keyOfSrc(s.transition?.src);
    if (k) keys.add(k);
  }
  return keys;
}

export async function keepOwnPackRefs(scenes: Scene[], workspace: unknown): Promise<Scene[]> {
  const keys = keysIn(scenes);
  if (!keys.size) return scenes;
  const workspaceId = workspace && mongoose.Types.ObjectId.isValid(String(workspace)) ? new mongoose.Types.ObjectId(String(workspace)) : null;
  const own = new Set(workspaceId
    ? (await ShowPackVersion.find({ key: { $in: [...keys] }, workspaceId }).select('key').lean<Array<{ key: string }>>()).map((v) => v.key)
    : []);
  return scenes.map((s) => {
    const k = keyOfSrc(s.transition?.src);
    const transition = s.transition && k && !own.has(k) ? { ...s.transition, src: '' } : s.transition;
    return { ...s, transition, layers: s.layers.filter((l) => l.type !== 'theme' || own.has(String(l.props.key))) };
  });
}
