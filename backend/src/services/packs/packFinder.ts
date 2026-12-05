import mongoose from 'mongoose';
import { ShowPack, ShowPackVersion, type IShowPackVersion } from '../../models/ShowPack';
import { packManifest, type PackManifest } from '../../utils/packRestyle';
import { restyleManifest } from '../../utils/packBuild';
import { importedRestyleManifest } from '../../utils/packImported';
import type { FindPack } from '../../utils/packLookRules';

/**
 * Which pack manifests a look change may use (docs/THEME_PACKS.md 11 and 13):
 * Cue's own packs, and the packs made in the theme builder or imported in the
 * setup's own workspace (only those: a pack id of another workspace finds
 * nothing). An imported pack is found as its stored version's screens
 * (utils/packImported.ts), keyed by that version's own key. The
 * server builds every restyle from these stored manifests, never from the
 * request, so a builder pack's update, palettes and words go through the
 * same checks as Cue's own packs (utils/packLookRules.ts). A version that is
 * pending, off, or of a pack that is off is not found.
 */

type Id = mongoose.Types.ObjectId;

export async function packFinder(workspaceId: unknown, ids: unknown[]): Promise<FindPack> {
  const wanted = [...new Set(ids.filter((x): x is string => typeof x === 'string' && /^[a-z0-9-]{1,40}$/.test(x) && !packManifest(x)))];
  const ws = workspaceId && mongoose.Types.ObjectId.isValid(String(workspaceId)) ? new mongoose.Types.ObjectId(String(workspaceId)) : null;
  const found = new Map<string, PackManifest[]>();
  if (ws && wanted.length) {
    const packs = await ShowPack.find({ workspaceId: ws, slug: { $in: wanted }, status: 'active' }).select('_id slug').lean<Array<{ _id: Id; slug: string }>>();
    const versions = await ShowPackVersion.find({ workspaceId: ws, packId: { $in: packs.map((p) => p._id) }, status: 'active' }).sort({ seq: -1 }).lean<IShowPackVersion[]>();
    for (const p of packs) {
      const list = versions.filter((v) => String(v.packId) === String(p._id)).map((v) => restyleManifest(v.manifest) ?? importedRestyleManifest(v.manifest, v.key)).filter((m): m is PackManifest => Boolean(m));
      if (list.length) found.set(p.slug, list);
    }
  }
  return (id, version) => {
    const builtin = packManifest(id);
    if (builtin) return builtin;
    const list = typeof id === 'string' ? found.get(id) : undefined;
    return version ? list?.find((m) => m.version === version) : list?.[0];
  };
}
