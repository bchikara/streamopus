import mongoose from 'mongoose';
import { ShowPack, ShowPackVersion, PackBlock, PackTakedown, type IShowPack, type IShowPackVersion } from '../../models/ShowPack';
import Setup from '../../models/Setup';
import { deleteObject } from '../r2Service';
import { blobKey, versionTaken } from './importPack';
import { forgetKeys } from './packStore';
import { clearTakedownOf, mayRemovePack, recordTakedown } from './takedown';
import { env } from '../../config/env';
import { logger } from '../../utils/logger';

/**
 * Imported show packs after the scan (docs/THEME_PACKS.md 3.3 and 5.2):
 * listing (only the workspace's own), "Add to my themes", cancel, takedown by
 * a workspace admin (turn off / on), removal, moving a setup to the latest
 * version, and Cue staff blocking a hash everywhere. Callers check roles.
 */

type Id = mongoose.Types.ObjectId;
const oid = (v: unknown): Id | null => (typeof v === 'string' && mongoose.Types.ObjectId.isValid(v) ? new mongoose.Types.ObjectId(v) : null);

export interface VersionView {
  id: string; seq: number; version: string; key: string; status: string; createdAt: string;
  manifest: IShowPackVersion['manifest']; scan: IShowPackVersion['scan']; frameBase: string;
}
/** `removable`: whether the person asking may remove it (takedown.ts mayRemovePack); absent when no viewer was given. */
/** `kind`: imported, or made in Cue's theme builder; `sourceSetupId`: (built) the setup it was last saved from. */
export interface PackView { id: string; slug: string; name: string; status: string; private: true; kind: 'imported' | 'built'; sourceSetupId?: string; versions: VersionView[]; latest: string | null; removable?: boolean }
export interface PackViewer { userId: string; manager: boolean }

export const frameBase = (key: string): string => `${env.PACK_CONTENT_ORIGIN}/p/${key}/`;

export function versionView(v: IShowPackVersion): VersionView {
  return { id: String(v._id), seq: v.seq, version: v.version, key: v.key, status: v.status, createdAt: v.createdAt.toISOString(), manifest: v.manifest, scan: v.scan, frameBase: frameBase(v.key) };
}

/** The workspace's packs, newest version first; pending scans are not listed. */
export async function listPacks(workspaceId: Id, viewer?: PackViewer): Promise<PackView[]> {
  const packs = await ShowPack.find({ workspaceId }).sort({ createdAt: 1 }).lean<Array<IShowPack & { _id: Id }>>();
  const versions = await ShowPackVersion.find({ workspaceId, status: { $ne: 'pending' } }).sort({ seq: -1 });
  return packs.map((p) => {
    const mine = versions.filter((v) => String(v.packId) === String(p._id));
    const latest = mine.find((v) => v.status === 'active');
    const removable = viewer ? { removable: mayRemovePack({ manager: viewer.manager, importer: String(p.userId) === viewer.userId, status: p.status }) } : {};
    return { id: String(p._id), slug: p.slug, name: p.name, status: p.status, private: true as const, kind: p.kind ?? 'imported', ...(p.sourceSetupId ? { sourceSetupId: String(p.sourceSetupId) } : {}), versions: mine.map(versionView), latest: latest ? String(latest._id) : null, ...removable };
  }).filter((p) => p.versions.length > 0);
}

/** A version of this workspace, any status. */
export async function versionIn(workspaceId: Id, versionId: unknown): Promise<IShowPackVersion | null> {
  const id = oid(versionId);
  return id ? ShowPackVersion.findOne({ _id: id, workspaceId }) : null;
}

export async function packIn(workspaceId: Id, packId: unknown): Promise<IShowPack | null> {
  const id = oid(packId);
  return id ? ShowPack.findOne({ _id: id, workspaceId }) : null;
}

/** "Add to my themes": the pending version becomes usable; a second press answers the same. 'taken' when that number was added meanwhile (two scans of one version). */
export async function confirmVersion(v: IShowPackVersion): Promise<IShowPackVersion | 'taken'> {
  if (v.status !== 'pending') return v;
  if (await versionTaken(v.packId, v.version, v._id as Id)) return 'taken';
  await ShowPackVersion.updateOne({ _id: v._id, status: 'pending' }, { $set: { status: 'active' }, $unset: { pendingUntil: 1 } });
  await ShowPack.updateOne({ _id: v.packId }, { $max: { latestSeq: v.seq } });
  return (await ShowPackVersion.findById(v._id)) ?? v;
}

/** Storage files no other version of the workspace still uses are removed. */
async function dropBlobs(workspaceId: Id, shas: string[]): Promise<void> {
  const unique = [...new Set(shas)];
  const kept = new Set((await ShowPackVersion.find({ workspaceId, 'files.sha256': { $in: unique } }).select('files.sha256').lean<Array<{ files: Array<{ sha256: string }> }>>())
    .flatMap((v) => v.files.map((f) => f.sha256)));
  for (const sha of unique) if (!kept.has(sha)) await deleteObject(blobKey(String(workspaceId), sha)).catch((e: Error) => logger.warn('Pack file not removed', { error: e.message }));
}

/** Cancel a scan: the pending version and its files go; a pack with no other version goes too. */
export async function cancelVersion(v: IShowPackVersion): Promise<void> {
  if (v.status !== 'pending') return;
  await ShowPackVersion.deleteOne({ _id: v._id, status: 'pending' });
  await dropBlobs(v.workspaceId, v.files.map((f) => f.sha256));
  if (!(await ShowPackVersion.exists({ packId: v.packId }))) await ShowPack.deleteOne({ _id: v.packId });
}

/** Takedown inside the workspace: every version stops loading at once (the pack origin asks again within seconds). */
export async function setPackStatus(pack: IShowPack, on: boolean, userId: string): Promise<void> {
  pack.status = on ? 'active' : 'disabled';
  if (on) { pack.disabledBy = undefined; pack.disabledAt = undefined; } else { pack.disabledBy = new mongoose.Types.ObjectId(userId); pack.disabledAt = new Date(); }
  await pack.save();
  // The takedown outlives the pack: removing it and importing the same content again stays refused.
  if (on) await clearTakedownOf(pack); else await recordTakedown(pack, userId);
  const keys = (await ShowPackVersion.find({ packId: pack._id }).select('key').lean<Array<{ key: string }>>()).map((v) => v.key);
  forgetKeys(keys);
}

export async function deletePack(pack: IShowPack): Promise<void> {
  const versions = await ShowPackVersion.find({ packId: pack._id }).select('key files.sha256').lean<Array<{ key: string; files: Array<{ sha256: string }> }>>();
  await ShowPackVersion.deleteMany({ packId: pack._id });
  await pack.deleteOne();
  forgetKeys(versions.map((v) => v.key));
  await dropBlobs(pack.workspaceId, versions.flatMap((v) => v.files.map((f) => f.sha256)));
}

/** Theme layers and stingers of a setup that use an older version of this pack now use the latest. Answers how many changed. */
export async function moveSetupToLatest(pack: IShowPack, setupId: Id): Promise<{ changed: number; version: string } | null> {
  const versions = await ShowPackVersion.find({ packId: pack._id, status: 'active' }).sort({ seq: -1 }).select('key version').lean<Array<{ key: string; version: string }>>();
  const latest = versions[0];
  if (!latest) return null;
  const old = new Set(versions.slice(1).map((v) => v.key));
  const setup = await Setup.findById(setupId);
  if (!setup) return null;
  let changed = 0;
  const scenes = (setup.toObject().scenes ?? []) as Array<{ layers: Array<{ type: string; props: Record<string, unknown> }>; transition?: { src?: string } }>;
  for (const s of scenes) {
    for (const l of s.layers) if (l.type === 'theme' && old.has(String(l.props.key))) { l.props = { ...l.props, key: latest.key }; changed++; }
    const m = /^@pack\/([0-9a-f]{32})\/(.+)$/.exec(s.transition?.src ?? '');
    if (s.transition && m && old.has(m[1])) { s.transition.src = `@pack/${latest.key}/${m[2]}`; changed++; }
  }
  if (changed) { setup.set('scenes', scenes); setup.markModified('scenes'); setup.scenesRev = (setup.scenesRev ?? 0) + 1; await setup.save(); }
  return { changed, version: latest.version };
}

/** Cue staff: a hash (archive or any file) is refused at import and stops loading everywhere. */
export async function blockHash(sha256: string, reason: string, by: string): Promise<number> {
  await PackBlock.updateOne({ sha256 }, { $setOnInsert: { sha256, reason: reason.slice(0, 200), by: new mongoose.Types.ObjectId(by) } }, { upsert: true });
  const hit = await ShowPackVersion.find({ $or: [{ archiveSha256: sha256 }, { 'files.sha256': sha256 }] }).select('key').lean<Array<{ key: string }>>();
  forgetKeys(hit.map((v) => v.key));
  return hit.length;
}

/** A removed workspace takes its imported packs, their files and its takedowns with it (account deletion, services/workspaceCleanup.ts). */
export async function deletePacksOfWorkspaces(workspaceIds: Id[]): Promise<void> {
  if (!workspaceIds.length) return;
  for (const pack of await ShowPack.find({ workspaceId: { $in: workspaceIds } })) await deletePack(pack);
  // Pending imports of a pack row already gone, and the takedowns.
  for (const v of await ShowPackVersion.find({ workspaceId: { $in: workspaceIds }, status: 'pending' })) await cancelVersion(v);
  await PackTakedown.deleteMany({ workspaceId: { $in: workspaceIds } });
}
