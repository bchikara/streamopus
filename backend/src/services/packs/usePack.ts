import mongoose from 'mongoose';
import Brand from '../../models/Brand';
import Setup, { type ISetup } from '../../models/Setup';
import { ShowPack, ShowPackVersion } from '../../models/ShowPack';
import { sanitizeScenes } from '../../utils/sceneSchema';
import { importedRestyleManifest } from '../../utils/packImported';
import { freshScenes, packBrand, withThemePalette } from '../../utils/packRestyle';
import type { BrandKit } from '../../utils/brandSchema';
import { keepOwnPackRefs } from './setupLayers';

/**
 * "Use" on an imported pack in the gallery (docs/THEME_PACKS.md 15): a new
 * setup and brand kit made by the server from the stored version, the same
 * scenes "Change pack" builds (utils/packImported.ts: one scene per screen the
 * pack has, "Live, no camera" included), every scene and layer tagged, so a
 * later change of pack replaces them instead of adding beside them. The
 * request names only the version, a palette of the pack's own and a name;
 * the version must be on and of a pack that is on in the caller's workspace.
 */

type Id = mongoose.Types.ObjectId;
export type UseResult = { ok: true; setup: ISetup; brand: BrandKit & { id: string } } | { ok: false; status: number; message: string };

interface UseInput { ws: Id; userId: string; filter: Record<string, unknown>; versionId: unknown; palette: unknown; name: unknown }

export async function useImportedPack(i: UseInput): Promise<UseResult> {
  const id = typeof i.versionId === 'string' && mongoose.Types.ObjectId.isValid(i.versionId) ? new mongoose.Types.ObjectId(i.versionId) : null;
  const v = id ? await ShowPackVersion.findOne({ _id: id, workspaceId: i.ws, status: 'active' }) : null;
  const pack = v ? await ShowPack.findOne({ _id: v.packId, workspaceId: i.ws }).select('slug status kind').lean<{ slug: string; status: string; kind?: string }>() : null;
  if (!v || !pack) return { ok: false, status: 404, message: 'That pack was not found in this workspace.' };
  if (pack.status !== 'active') return { ok: false, status: 403, message: 'An owner or admin turned this pack off.' };
  const m = pack.kind === 'built' ? undefined : importedRestyleManifest(v.manifest, v.key);
  if (!m || m.id !== pack.slug) return { ok: false, status: 400, message: 'This pack has none of the screens Cue can make a setup from.' };
  const palette = typeof i.palette === 'string' && m.palettes.some((p) => p.id === i.palette) ? i.palette : m.palettes[0]?.id;
  const cleaned = sanitizeScenes(withThemePalette(freshScenes(m, {}), m, palette));
  if (typeof cleaned === 'string') return { ok: false, status: 400, message: cleaned };
  const scenes = await keepOwnPackRefs(cleaned, i.ws);
  const name = (typeof i.name === 'string' ? i.name.replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, 60) : '') || m.name;
  const kit = packBrand(m, palette);
  const brand = await Brand.create({ ...kit, userId: new mongoose.Types.ObjectId(i.userId), workspaceId: i.ws });
  const first = (await Setup.countDocuments(i.filter)) === 0;
  const setup = await Setup.create({
    userId: new mongoose.Types.ObjectId(i.userId), workspaceId: i.ws, name, isDefault: first, quality: '1080p', destinations: [], scenes, brandId: brand._id,
  });
  return { ok: true, setup, brand: { ...kit, id: String(brand._id) } };
}
