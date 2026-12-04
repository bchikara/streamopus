import { createHash } from 'crypto';
import { PackBlock, ShowPack, ShowPackVersion, type IShowPack, type IShowPackVersion } from '../../models/ShowPack';
import { getSmallObject } from '../r2Service';
import { PACK_LIMITS } from '../../utils/packZip';
import { exportName, exportPackZip } from '../../utils/packExport';
import { blobKey } from './importPack';

/**
 * `.cuepack` export of one version of a workspace's imported pack
 * (docs/THEME_PACKS.md 10.4). The caller has already found the pack in the
 * caller's own workspace (managePacks.packIn); the files are read only from
 * that workspace's storage folder and only by the hashes the version lists,
 * and each one is checked against its hash, so nothing else can be pulled in.
 * A pack an admin turned off, or that Cue staff blocked, is not exported.
 */

export type ExportResult = { ok: true; name: string; body: Buffer } | { ok: false; status: number; message: string };

async function versionToExport(pack: IShowPack, versionId: unknown): Promise<IShowPackVersion | null> {
  const q = { packId: pack._id, workspaceId: pack.workspaceId, status: 'active' as const };
  if (typeof versionId === 'string' && /^[0-9a-f]{24}$/.test(versionId)) return ShowPackVersion.findOne({ ...q, _id: versionId });
  return ShowPackVersion.findOne(q).sort({ seq: -1 });
}

/** Reads one stored file; checks pass their own store. */
export type ReadBlob = (storageKey: string) => Promise<Buffer | null>;
const readStored: ReadBlob = (k) => getSmallObject(k, PACK_LIMITS.maxFileBytes);

export async function exportPack(pack: IShowPack, versionId: unknown, read: ReadBlob = readStored): Promise<ExportResult> {
  const fresh = await ShowPack.findOne({ _id: pack._id, workspaceId: pack.workspaceId }).select('status').lean<{ status: string }>();
  if (!fresh || fresh.status !== 'active') return { ok: false, status: 403, message: 'This pack was turned off in this workspace, so it cannot be exported.' };
  const v = await versionToExport(pack, versionId);
  if (!v) return { ok: false, status: 404, message: 'That version of the pack was not found.' };
  if (await PackBlock.exists({ sha256: { $in: [v.archiveSha256, ...v.files.map((f) => f.sha256)] } })) return { ok: false, status: 403, message: 'Cue has turned this pack off.' };
  const files: Array<{ path: string; data: Buffer }> = [];
  for (const f of v.files) {
    const data = await read(blobKey(String(pack.workspaceId), f.sha256));
    if (!data || createHash('sha256').update(data).digest('hex') !== f.sha256) return { ok: false, status: 409, message: `${f.path} is missing from storage. Import the pack again.` };
    files.push({ path: f.path, data });
  }
  return { ok: true, name: exportName(v.manifest), body: exportPackZip(v.manifest, files) };
}
