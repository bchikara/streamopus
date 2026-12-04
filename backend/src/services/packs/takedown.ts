import mongoose from 'mongoose';
import { PackTakedown, ShowPackVersion, type IShowPack } from '../../models/ShowPack';

/**
 * Workspace takedowns that survive removal (security review 2026-12-03, docs/THEME_PACKS.md 10.2).
 * Turning a pack off records its id and every archive hash it was imported from; an import whose
 * id or archive matches is refused until an owner or admin clears the takedown (or turns the pack
 * back on while it still exists). Who may remove a pack is decided by `mayRemovePack` (pure).
 */

type Id = mongoose.Types.ObjectId;

/** Remove a pack: an owner or admin always; the person who imported it only while it is on (never to undo a takedown). */
export function mayRemovePack(input: { manager: boolean; importer: boolean; status: 'active' | 'disabled' }): boolean {
  if (input.manager) return true;
  return input.importer && input.status !== 'disabled';
}

export async function recordTakedown(pack: IShowPack, by: string): Promise<void> {
  const hashes = (await ShowPackVersion.find({ packId: pack._id }).select('archiveSha256').lean<Array<{ archiveSha256: string }>>()).map((v) => v.archiveSha256);
  await PackTakedown.updateOne(
    { workspaceId: pack.workspaceId, slug: pack.slug },
    { $set: { name: pack.name, by: new mongoose.Types.ObjectId(by) }, $addToSet: { archiveHashes: { $each: hashes } } },
    { upsert: true },
  );
}

export async function clearTakedownOf(pack: Pick<IShowPack, 'workspaceId' | 'slug'>): Promise<void> {
  await PackTakedown.deleteOne({ workspaceId: pack.workspaceId, slug: pack.slug });
}

/** True when this workspace has turned this pack (by id or by the same archive) off. */
export async function takenDown(workspaceId: Id, slug: string, archiveSha256: string): Promise<boolean> {
  return Boolean(await PackTakedown.exists({ workspaceId, $or: [{ slug }, { archiveHashes: archiveSha256 }] }));
}

export async function listTakedowns(workspaceId: Id): Promise<Array<{ id: string; slug: string; name: string; at: string }>> {
  const rows = await PackTakedown.find({ workspaceId }).sort({ createdAt: -1 }).lean<Array<{ _id: Id; slug: string; name: string; createdAt: Date }>>();
  return rows.map((r) => ({ id: String(r._id), slug: r.slug, name: r.name, at: r.createdAt.toISOString() }));
}

export async function clearTakedown(workspaceId: Id, id: unknown): Promise<boolean> {
  if (typeof id !== 'string' || !mongoose.Types.ObjectId.isValid(id)) return false;
  return (await PackTakedown.deleteOne({ _id: new mongoose.Types.ObjectId(id), workspaceId })).deletedCount === 1;
}
