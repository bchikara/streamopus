import mongoose from 'mongoose';
import Brand from '../../models/Brand';
import Setup, { type ISetup } from '../../models/Setup';
import { ShowPack, ShowPackVersion, type IShowPackVersion } from '../../models/ShowPack';
import { sanitizeScenes, type Scene } from '../../utils/sceneSchema';
import { importedRestyleManifest } from '../../utils/packImported';
import { tagUseScenes, untaggedThemeKeys, type UseVersion } from '../../utils/packUseRepair';
import { setupWorkspaceId } from '../setupDestinations';
import { logger } from '../../utils/logger';
import { viewingAs } from '../../startup/readOnlyGuard';

/**
 * Lazy repair of setups made with "Use" from an imported pack before the
 * server built and tagged those scenes (docs/THEME_PACKS.md 15). Run when the
 * setups are listed, before a look change and before "Update to x.y.z": the
 * versions are looked up only in the setup's own workspace, only when they and
 * their pack are on, and the scenes are tagged by utils/packUseRepair.ts
 * (tags only, nothing visible changes). The setup's kit gets the pack's id when
 * only this setup uses it, so a palette change is not read as a switch.
 * The scenes revision is not raised: an editor open elsewhere keeps saving.
 */

type Id = mongoose.Types.ObjectId;

async function useVersions(ws: unknown, keys: string[]): Promise<UseVersion[]> {
  if (!ws || !mongoose.Types.ObjectId.isValid(String(ws))) return [];
  const workspaceId = new mongoose.Types.ObjectId(String(ws));
  const versions = await ShowPackVersion.find({ workspaceId, key: { $in: keys }, status: 'active' }).lean<IShowPackVersion[]>();
  if (!versions.length) return [];
  const packs = await ShowPack.find({ workspaceId, _id: { $in: versions.map((v) => v.packId) }, status: 'active', kind: { $ne: 'built' } }).select('_id slug').lean<Array<{ _id: Id; slug: string }>>();
  const out: UseVersion[] = [];
  for (const v of versions) {
    const pack = packs.find((p) => String(p._id) === String(v.packId));
    const manifest = pack ? importedRestyleManifest(v.manifest, v.key) : undefined;
    if (pack && manifest && manifest.id === pack.slug) out.push({ slug: pack.slug, key: v.key, pack: manifest });
  }
  return out;
}

/** True when the setup's scenes were tagged (and saved). */
export async function repairUseScenes(setup: ISetup): Promise<boolean> {
  const cleaned = sanitizeScenes(Array.isArray(setup.scenes) ? setup.scenes : []);
  if (typeof cleaned === 'string') return false;
  const keys = untaggedThemeKeys(cleaned);
  if (!keys.length) return false;
  const tagged = tagUseScenes(cleaned, await useVersions(await setupWorkspaceId(setup), keys));
  if (!tagged) return false;
  setup.set('scenes', tagged.scenes as Scene[]);
  setup.markModified('scenes');
  await setup.save();
  if (setup.brandId && tagged.slugs.length === 1 && !(await Setup.exists({ brandId: setup.brandId, _id: { $ne: setup._id } }))) {
    await Brand.updateOne({ _id: setup.brandId, $or: [{ pack: { $exists: false } }, { pack: '' }, { pack: null }] }, { $set: { pack: tagged.slugs[0] } });
  }
  return true;
}

/** The setups that may need it, repaired; never throws (a list must still load). */
export async function repairListed(setups: ISetup[]): Promise<void> {
  // Staff "view as" reads change nothing; the person's own next list repairs them.
  if (viewingAs()) return;
  for (const s of setups) {
    const scenes = Array.isArray(s.scenes) ? (s.scenes as unknown as Scene[]) : [];
    if (!scenes.some((x) => !x.pack && x.layers?.some((l) => l.type === 'theme'))) continue;
    await repairUseScenes(s).catch((e: Error) => logger.warn('Pack tags not repaired', { setupId: String(s._id), error: e.message }));
  }
}
