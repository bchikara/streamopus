import { unlink } from 'fs/promises';
import path from 'path';
import mongoose from 'mongoose';
import { Asset, AssetFolder, type IAsset } from '../../models/Asset';
import Background from '../../models/Background';
import { SoundFile } from '../../models/SoundFile';
import { logger } from '../../utils/logger';
import { deleteObject } from '../r2Service';
import { ownerScope, type AssetOwner } from './owner';
import { srcsOf } from './registry';
import { assetFolderProblem, cleanName, cleanTags, deleteGuard, folderDeletePlan, folderParentProblem, MAX_ASSET_NAME, MAX_FOLDER_NAME, nextFolderName, type FolderLite } from './rules';
import { forgetUsage, usageMap } from './usage';
import { usagesOf, type Usage } from './usageScan';

/** Rename, tag, move and delete files and folders of the library. Every query is scoped by owner.ts. */

export type Outcome<T> = { ok: true; value: T } | { ok: false; status: number; message: string; extra?: Record<string, unknown> };
const no = <T>(status: number, message: string, extra?: Record<string, unknown>): Outcome<T> => ({ ok: false, status, message, extra });
const validId = (v: unknown): v is string => typeof v === 'string' && /^[0-9a-f]{24}$/i.test(v);

export async function findAsset(owner: AssetOwner, id: unknown): Promise<IAsset | null> {
  return validId(id) ? Asset.findOne({ _id: id, ...ownerScope(owner) }) : null;
}

async function foldersOf(owner: AssetOwner): Promise<FolderLite[]> {
  const rows = await AssetFolder.find(ownerScope(owner)).select('parentId').lean<Array<{ _id: mongoose.Types.ObjectId; parentId: mongoose.Types.ObjectId | null }>>();
  return rows.map((r) => ({ id: String(r._id), parentId: r.parentId ? String(r.parentId) : null }));
}

const folderIdOf = (v: unknown): string | null | undefined => (v === null ? null : validId(v) ? v : undefined);

/** PATCH body: any of name, tags, folderId (null: out of every folder). */
export async function patchAsset(owner: AssetOwner, id: unknown, body: Record<string, unknown>): Promise<Outcome<IAsset>> {
  const a = await findAsset(owner, id);
  if (!a) return no(404, 'That file is not in your library any more.');
  const set: Record<string, unknown> = {};
  if ('name' in body) {
    const name = cleanName(body.name, MAX_ASSET_NAME);
    if (!name) return no(400, 'Give the file a name.');
    set.name = name;
  }
  if ('tags' in body) set.tags = cleanTags(body.tags);
  if ('folderId' in body) {
    const folderId = folderIdOf(body.folderId);
    if (folderId === undefined) return no(400, 'That folder is not there any more.');
    const problem = assetFolderProblem(folderId, await foldersOf(owner));
    if (problem) return no(400, problem);
    set.folderId = folderId ? new mongoose.Types.ObjectId(folderId) : null;
  }
  a.set(set);
  await a.save();
  return { ok: true, value: a };
}

/** The places using the file, with links. */
export async function usageOfAsset(owner: AssetOwner, a: IAsset): Promise<Usage[]> {
  return usagesOf(srcsOf(a), await usageMap(owner));
}

async function removeStored(a: IAsset): Promise<void> {
  for (const src of srcsOf(a)) {
    if (src.startsWith('/api/setups/assets/')) {
      if (!(await deleteObject(`uploads/setup-assets/${src.slice('/api/setups/assets/'.length)}`))) logger.warn('Asset library: stored file not deleted', { src });
    } else if (src.startsWith('/uploads/backgrounds/')) {
      const name = path.basename(src);
      if (/^[\w.-]+$/.test(name)) await unlink(path.join(process.cwd(), 'uploads', 'backgrounds', name)).catch(() => undefined);
    }
  }
}

/** Deletes the file everywhere it is stored. In use: refused with the places unless `force` ("remove anyway"). */
export async function deleteAsset(owner: AssetOwner, id: unknown, force: boolean): Promise<Outcome<{ removed: true }>> {
  const a = await findAsset(owner, id);
  if (!a) return no(404, 'That file is not in your library any more.');
  forgetUsage(owner);
  const usages = await usageOfAsset(owner, a);
  const guard = deleteGuard(usages.length, force);
  if (!guard.ok) return no(guard.status, guard.message, { code: 'in-use', usages });
  if (a.soundId) await SoundFile.deleteOne({ _id: a.soundId, ...ownerScope(owner) });
  if (a.backgroundId) await Background.deleteOne({ _id: a.backgroundId, ...ownerScope(owner) });
  await removeStored(a);
  await Asset.deleteOne({ _id: a._id, ...ownerScope(owner) });
  forgetUsage(owner);
  return { ok: true, value: { removed: true } };
}

/** Drops the library row of a file deleted from its own place (an editor sound, a studio background). */
export async function forgetAssetBySrc(owner: AssetOwner, src: string): Promise<void> {
  await Asset.deleteOne({ ...ownerScope(owner), src }).catch(() => undefined);
  forgetUsage(owner);
}

export async function createFolder(owner: AssetOwner, body: Record<string, unknown>): Promise<Outcome<{ id: string; name: string; parentId: string | null }>> {
  const parentId = folderIdOf(body.parentId ?? null);
  if (parentId === undefined) return no(400, 'That folder is not there any more.');
  const problem = folderParentProblem(null, parentId, await foldersOf(owner));
  if (problem) return no(400, problem);
  const siblings = await AssetFolder.find({ ...ownerScope(owner), parentId }).select('name').lean<Array<{ name: string }>>();
  const name = cleanName(body.name, MAX_FOLDER_NAME) ?? nextFolderName(siblings.map((s) => s.name));
  const f = await AssetFolder.create({ ...ownerScope(owner), name, parentId });
  return { ok: true, value: { id: String(f._id), name: f.name, parentId } };
}

/** PATCH body: name and/or parentId (null: top level). */
export async function patchFolder(owner: AssetOwner, id: unknown, body: Record<string, unknown>): Promise<Outcome<{ id: string; name: string; parentId: string | null }>> {
  const f = validId(id) ? await AssetFolder.findOne({ _id: id, ...ownerScope(owner) }) : null;
  if (!f) return no(404, 'That folder is not there any more.');
  if ('name' in body) {
    const name = cleanName(body.name, MAX_FOLDER_NAME);
    if (!name) return no(400, 'Give the folder a name.');
    f.name = name;
  }
  if ('parentId' in body) {
    const parentId = folderIdOf(body.parentId);
    if (parentId === undefined) return no(400, 'That folder is not there any more.');
    const problem = folderParentProblem(String(f._id), parentId, await foldersOf(owner));
    if (problem) return no(400, problem);
    f.parentId = parentId ? new mongoose.Types.ObjectId(parentId) : null;
  }
  await f.save();
  return { ok: true, value: { id: String(f._id), name: f.name, parentId: f.parentId ? String(f.parentId) : null } };
}

/** Deletes a folder, never its files: they move to where the folder was, its subfolders to the top level. */
export async function deleteFolder(owner: AssetOwner, id: unknown): Promise<Outcome<{ removed: true }>> {
  const plan = validId(id) ? folderDeletePlan(id, await foldersOf(owner)) : null;
  if (!plan || !validId(id)) return no(404, 'That folder is not there any more.');
  const to = plan.assetsTo ? new mongoose.Types.ObjectId(plan.assetsTo) : null;
  await Asset.updateMany({ ...ownerScope(owner), folderId: new mongoose.Types.ObjectId(id) }, { $set: { folderId: to } });
  if (plan.lift.length) await AssetFolder.updateMany({ ...ownerScope(owner), _id: { $in: plan.lift } }, { $set: { parentId: null } });
  await AssetFolder.deleteOne({ _id: id, ...ownerScope(owner) });
  return { ok: true, value: { removed: true } };
}
