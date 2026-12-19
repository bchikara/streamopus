import { createHash, randomBytes } from 'crypto';
import mongoose from 'mongoose';
import { readPackZip } from '../../utils/packZip';
import { readManifest, type PackManifest } from '../../utils/packManifest';
import { typePackFile, type PackFileKind, type TypedFile } from '../../utils/packFiles';
import { scanCode } from '../../utils/packScan';
import { checkSound } from '../soundFiles';
import { playableVideo } from '../setupAssets';
import { putBuffer } from '../r2Service';
import { takenDown } from './takedown';
import { PackBlock, ShowPack, ShowPackVersion, type IShowPackVersion, type PackKind, type PackScanResult } from '../../models/ShowPack';
import { BUILD_CONTRACT, buildManifest } from '../../utils/packBuild';
import { readBuildImport } from '../../utils/packBuildImport';
import { BUILTIN_IDS } from '../../utils/packBuildRequest';
import { newerVersion } from '../../utils/packRestyle';

/**
 * Import of a show pack (docs/THEME_PACKS.md 3.3), step one: unpack safely
 * (utils/packZip.ts), read or convert the manifest (utils/packManifest.ts),
 * type every file by content (utils/packFiles.ts), probe videos and sounds,
 * scan the code (warnings only), refuse blocked hashes, store the files per
 * workspace, and keep the result as a *pending* version. Nothing is usable
 * until the person presses "Add to my themes" (services/packs/managePacks.ts).
 */

export const MAX_PACKS_PER_WORKSPACE = 20;
export const MAX_VERSIONS_PER_PACK = 10;
const PENDING_MS = 60 * 60 * 1000;
const MAX_PROBLEMS = 8;

export type ImportResult =
  | { ok: true; version: IShowPackVersion; packName: string; isNewVersionOf: string | null }
  | { ok: false; status: number; message: string; problems: string[] };

const refuse = (message: string, problems: string[] = [], status = 400): ImportResult => ({ ok: false, status, message, problems });
export const blobKey = (workspaceId: string, sha256: string): string => `packs/${workspaceId}/${sha256}`;

/** Videos must play in every browser and the stream's Chrome; sounds must be sounds. */
export async function probe(file: TypedFile): Promise<string | null> {
  if (file.kind === 'video') {
    const v = await playableVideo(file.data, file.path.endsWith('.webm') ? 'webm' : 'mp4');
    return v.ok ? null : `${file.path}: ${v.message}`;
  }
  if (file.kind === 'audio') {
    const s = await checkSound(file.data);
    return s.ok ? null : `${file.path} is not a sound Cue can play`;
  }
  return null;
}

async function typeAll(files: Map<string, Buffer>): Promise<{ typed: TypedFile[]; problems: string[] }> {
  const typed: TypedFile[] = [];
  const problems: string[] = [];
  for (const [path, data] of files) {
    const t = typePackFile(path, data);
    if (!t.ok) { problems.push(t.message); if (problems.length >= MAX_PROBLEMS) break; continue; }
    typed.push(t.file);
  }
  for (const f of typed) {
    if (problems.length >= MAX_PROBLEMS) break;
    const p = await probe(f);
    if (p) problems.push(p);
  }
  return { typed, problems };
}

function scanOf(typed: TypedFile[], dropped: string[]): PackScanResult {
  const counts: Record<PackFileKind, number> = { image: 0, video: 0, font: 0, audio: 0, code: 0 };
  for (const f of typed) counts[f.kind]++;
  const code = typed.filter((f) => f.kind === 'code').map((f) => ({ path: f.path, text: f.data.toString('utf8') }));
  return {
    warnings: scanCode(code), dropped: dropped.slice(0, 50), counts,
    bytes: typed.reduce((n, f) => n + f.bytes, 0), files: typed.length,
    webgl: code.some((c) => /getContext\(\s*['"`](webgl2?|experimental-webgl)/.test(c.text)),
  };
}

async function blocked(archive: string, typed: TypedFile[]): Promise<boolean> {
  return Boolean(await PackBlock.exists({ sha256: { $in: [archive, ...typed.map((f) => f.sha256)] } }));
}

/** The pack row for this id in the workspace (made on first import), or why not. */
async function packFor(workspaceId: mongoose.Types.ObjectId, userId: string, m: PackManifest): Promise<{ id: mongoose.Types.ObjectId; name: string; existing: boolean } | string> {
  const kind: PackKind = m.contract === BUILD_CONTRACT ? 'built' : 'imported';
  const found = await ShowPack.findOne({ workspaceId, slug: m.id }).select('_id name status kind').lean<{ _id: mongoose.Types.ObjectId; name: string; status: string; kind?: PackKind }>();
  if (found) {
    // A pack made in Cue and an imported one never share an id: versions of one pack are all of one kind.
    if ((found.kind ?? 'imported') !== kind) return kind === 'built' ? 'An imported pack in this workspace already uses this id.' : 'A pack made in Cue in this workspace already uses this id. Change the id in pack.json.';
    if (found.status === 'disabled') return 'This pack was turned off in this workspace. An admin can turn it back on first.';
    const versions = await ShowPackVersion.countDocuments({ packId: found._id, status: { $ne: 'pending' } });
    if (versions >= MAX_VERSIONS_PER_PACK) return `A pack keeps up to ${MAX_VERSIONS_PER_PACK} versions. Remove the pack and import it again.`;
    return { id: found._id, name: found.name, existing: true };
  }
  if ((await ShowPack.countDocuments({ workspaceId })) >= MAX_PACKS_PER_WORKSPACE) return `A workspace holds up to ${MAX_PACKS_PER_WORKSPACE} imported packs. Remove one first.`;
  try {
    const made = await ShowPack.create({ workspaceId, userId, slug: m.id, name: m.name, kind });
    return { id: made._id as mongoose.Types.ObjectId, name: m.name, existing: false };
  } catch {
    const again = await ShowPack.findOne({ workspaceId, slug: m.id }).select('_id name').lean<{ _id: mongoose.Types.ObjectId; name: string }>();
    return again ? { id: again._id, name: again.name, existing: true } : 'Could not save the pack. Try again.';
  }
}

/** Step one of an import: everything checked and stored, kept as a pending version for an hour. */
export async function importPack(input: { buffer: Buffer; userId: string; workspaceId: mongoose.Types.ObjectId }): Promise<ImportResult> {
  const zip = readPackZip(input.buffer);
  if (!zip.ok) return refuse(zip.message, zip.file ? [zip.message] : []);
  const read = readManifest(zip.files);
  if (!read.ok) return refuse(read.message);
  const { typed, problems } = await typeAll(read.files);
  if (problems.length) return refuse(problems.length === 1 ? problems[0] : `${problems.length} files cannot be used.`, problems);
  const key = randomBytes(16).toString('hex');
  const manifest = withBuild(read.manifest, read.buildRaw, typed, key);
  if (typeof manifest === 'string') return refuse(manifest);
  const archiveSha256 = createHash('sha256').update(input.buffer).digest('hex');
  if (await blocked(archiveSha256, typed)) return refuse('Cue has turned this pack off.', [], 403);
  if (await takenDown(input.workspaceId, manifest.id, archiveSha256)) return refuse('An owner or admin turned this pack off in this workspace. Ask them to clear it first.', [], 403);
  const scan = scanOf(typed, read.dropped);
  const pack = await packFor(input.workspaceId, input.userId, manifest);
  if (typeof pack === 'string') return refuse(pack, [], 409);
  // One version number, one version (docs/THEME_PACKS.md 15): scene tags, the look rules and the finder name a version by its number.
  if (pack.existing && await versionTaken(pack.id, manifest.version)) return refuse(sameVersionMessage(pack.name, manifest.version), [], 409);
  // Versions only go up, so "latest" and "Update to x.y.z" always mean the highest number (docs/THEME_PACKS.md 17).
  const latest = pack.existing ? await newerHeld(pack.id, manifest.version) : null;
  if (latest) return refuse(olderVersionMessage(pack.name, manifest.version, latest), [], 409);
  const ws = String(input.workspaceId);
  for (const f of typed) await putBuffer(blobKey(ws, f.sha256), f.data, f.mime);
  const version = await ShowPackVersion.create({
    packId: pack.id, workspaceId: input.workspaceId, userId: input.userId, seq: await nextSeq(pack.id), version: manifest.version,
    key, status: 'pending', manifest,
    files: typed.map((f) => ({ path: f.path, kind: f.kind, mime: f.mime, bytes: f.bytes, sha256: f.sha256 })),
    archiveSha256, scan, pendingUntil: new Date(Date.now() + PENDING_MS),
  });
  return { ok: true, version, packName: pack.name, isNewVersionOf: pack.existing ? pack.name : null };
}

/** A pack made in Cue's builder: its build checked with the builder's own rules and its files moved to `key`; any other pack as it is. */
function withBuild(m: PackManifest, raw: unknown, typed: TypedFile[], key: string): PackManifest | string {
  if (m.contract !== BUILD_CONTRACT) return m;
  if (m.id.length > 40) return 'A pack made in Cue has an id of up to 40 characters.';
  if (BUILTIN_IDS.has(m.id)) return 'This pack uses the id of one of Cue\'s own packs. Change the id in pack.json.';
  const build = readBuildImport(raw, m, typed, key);
  return typeof build === 'string' ? build : buildManifest({ slug: m.id, name: m.name, version: m.version, build });
}

/** The next free sequence number of a pack (pending rows that expired leave gaps). */
async function nextSeq(packId: mongoose.Types.ObjectId): Promise<number> {
  const top = await ShowPackVersion.findOne({ packId }).sort({ seq: -1 }).select('seq').lean<{ seq: number }>();
  return (top?.seq ?? 0) + 1;
}

export const sameVersionMessage = (name: string, version: string): string => `${name} ${version} is already in this workspace. Raise the version in pack.json and import it again.`;

/** Whether the pack already holds this version number (added or turned off; a pending scan does not count). */
export async function versionTaken(packId: mongoose.Types.ObjectId, version: string, except?: mongoose.Types.ObjectId): Promise<boolean> {
  return Boolean(await ShowPackVersion.exists({ packId, version, status: { $ne: 'pending' }, ...(except ? { _id: { $ne: except } } : {}) }));
}

export const olderVersionMessage = (name: string, version: string, latest: string): string => `${name} ${version} is older than the latest ${latest}. Raise the version in pack.json and import it again.`;

/** The pack's highest added version when it is above this one (a pending scan does not count), else null. */
export async function newerHeld(packId: mongoose.Types.ObjectId, version: string): Promise<string | null> {
  const held = await ShowPackVersion.find({ packId, status: { $ne: 'pending' } }).select('version').lean<Array<{ version: string }>>();
  const top = held.map((v) => v.version).reduce<string | null>((max, v) => (!max || newerVersion(v, max) ? v : max), null);
  return top && newerVersion(top, version) ? top : null;
}

/** A unique index refused the write: another row with that number was added first. */
export const isDuplicate = (e: unknown): boolean => typeof e === 'object' && e !== null && (e as { code?: unknown }).code === 11000;
