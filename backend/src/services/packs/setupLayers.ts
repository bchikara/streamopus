import mongoose from 'mongoose';
import type { Scene } from '../../utils/sceneSchema';
import { isMediaProp } from '../../utils/packBuild';
import { ShowPackVersion } from '../../models/ShowPack';

/**
 * Packs stay private to their workspace (docs/THEME_PACKS.md 1): a setup may
 * only hold theme layers, pack stingers and pack files (pictures, videos and
 * sounds of a pack made in the builder, `@pack/<key>/<path>` in any media
 * prop) of versions in the setup's own workspace. Anything else (a key copied
 * from another workspace, or one that no longer exists) is dropped on save.
 */

const keyOfSrc = (src: string | undefined): string | null => /^@pack\/([0-9a-f]{32})\//.exec(src ?? '')?.[1] ?? null;
const refsOf = (k: string, v: unknown): string[] => (typeof v === 'string' && isMediaProp(k) ? (k === 'srcs' ? v.split('|') : [v]) : []);

function keysIn(scenes: Scene[]): Set<string> {
  const keys = new Set<string>();
  const add = (k: string | null) => { if (k) keys.add(k); };
  for (const s of scenes) {
    for (const l of s.layers) {
      if (l.type === 'theme' && l.props.key) keys.add(String(l.props.key));
      for (const [k, v] of Object.entries(l.props)) for (const r of refsOf(k, v)) add(keyOfSrc(r));
    }
    add(keyOfSrc(s.transition?.src));
  }
  return keys;
}

/** A layer's media props with every pack file of another workspace taken out. */
function ownMedia(props: Scene['layers'][number]['props'], own: Set<string>): Scene['layers'][number]['props'] {
  const out = { ...props };
  for (const [k, v] of Object.entries(props)) {
    const refs = refsOf(k, v);
    if (!refs.length) continue;
    out[k] = refs.filter((r) => { const key = keyOfSrc(r); return !key || own.has(key); }).join('|');
  }
  return out;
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
    const layers = s.layers.filter((l) => l.type !== 'theme' || own.has(String(l.props.key))).map((l) => ({ ...l, props: ownMedia(l.props, own) }));
    return { ...s, transition, layers };
  });
}
