import mongoose from 'mongoose';
import { PackBlock, ShowPack, ShowPackVersion, type PackFileRow } from '../../models/ShowPack';
import { extOf, typePackFile, type TypedFile } from '../../utils/packFiles';
import { PACK_LIMITS } from '../../utils/packZip';
import { KEY_PREFIX } from '../setupAssets';
import { getSmallObject, putBuffer } from '../r2Service';
import { blobKey, probe } from './importPack';

/**
 * The pictures, videos and sounds of a pack made in the theme builder
 * (docs/THEME_PACKS.md 13). Every file a scene or the stinger names becomes
 * one of the pack's own files, typed by content with the import's rules
 * (utils/packFiles.ts: the extension must agree, SVG re-serialised from an
 * allow-list), videos and sounds probed like an import's, the import's
 * limits (15 MB a file, 50 MB and 400 files a pack), and stored per
 * workspace at `packs/<workspaceId>/<sha256>`. A file may come from:
 * - a scene upload (`/api/setups/assets/<uuid>.<ext>`, Cue's own upload names);
 * - a pack of this same workspace (`@pack/<key>/<path>`, an active version of
 *   a pack that is on): the stored file is reused by its hash, never read
 *   from another workspace's folder.
 * Anything else (a web address, another workspace's key) is refused.
 */

type Id = mongoose.Types.ObjectId;
export interface BuildIo {
  read: (storageKey: string, maxBytes: number) => Promise<Buffer | null>;
  put: (storageKey: string, data: Buffer, mime: string) => Promise<void>;
  probe: (f: TypedFile) => Promise<string | null>;
}
export const storageIo: BuildIo = { read: getSmallObject, put: putBuffer, probe };

export type Gathered = { ok: true; map: Map<string, string>; rows: PackFileRow[]; fresh: TypedFile[] } | { ok: false; message: string };

const UPLOAD = /^\/api\/setups\/assets\/((?:s-)?[0-9a-f-]{36}\.(png|jpg|gif|webp|svg|mp4|webm|mp3|wav|m4a|ogg))$/;
const PACK_REF = /^@pack\/([0-9a-f]{32})\/([\w-]+(?:\.[\w-]+)*(?:\/[\w-]+(?:\.[\w-]+)*)*)$/;
const MEDIA = new Set(['image', 'video', 'audio']);
const MB = 1024 * 1024;
const fail = (message: string): Gathered => ({ ok: false, message });
const assetPath = (sha: string, ext: string): string => `assets/${sha.slice(0, 24)}.${ext === 'jpeg' ? 'jpg' : ext}`;

/** Active versions of packs that are on in this workspace, by key, for the keys the scenes name. */
async function ownVersions(ws: Id, refs: string[]): Promise<Map<string, PackFileRow[]>> {
  const keys = [...new Set(refs.map((r) => PACK_REF.exec(r)?.[1]).filter((k): k is string => Boolean(k)))];
  if (!keys.length) return new Map();
  const versions = await ShowPackVersion.find({ key: { $in: keys }, workspaceId: ws, status: 'active' }).select('key packId files').lean<Array<{ key: string; packId: Id; files: PackFileRow[] }>>();
  const on = new Set((await ShowPack.find({ _id: { $in: versions.map((v) => v.packId) }, workspaceId: ws, status: 'active' }).select('_id').lean<Array<{ _id: Id }>>()).map((p) => String(p._id)));
  return new Map(versions.filter((v) => on.has(String(v.packId))).map((v) => [v.key, v.files]));
}

const TOO_BIG = `A pack can be up to ${PACK_LIMITS.maxTotalBytes / MB} MB. Use smaller pictures or shorter videos.`;
const TOO_MANY = `A pack can hold up to ${PACK_LIMITS.maxFiles} files.`;

/**
 * One scene upload read within what is left of the pack's budget (never more
 * than a file may hold, never past the pack's total), then typed and probed.
 * Nothing is buffered past the budget: the read itself stops there.
 */
async function fromUpload(file: string, io: BuildIo, left: number): Promise<{ row: PackFileRow; typed: TypedFile; read: number } | string> {
  const max = Math.min(PACK_LIMITS.maxFileBytes, left);
  const data = await io.read(`${KEY_PREFIX}${file}`, max);
  const overPack = max < PACK_LIMITS.maxFileBytes;
  if (!data) return overPack ? TOO_BIG : `${file} is missing or over ${PACK_LIMITS.maxFileBytes / MB} MB. A pack file can be up to ${PACK_LIMITS.maxFileBytes / MB} MB.`;
  if (data.length > max) return overPack ? TOO_BIG : `${file} is over ${PACK_LIMITS.maxFileBytes / MB} MB.`;
  const ext = extOf(file);
  const t = typePackFile(`assets/upload.${ext}`, data);
  if (!t.ok) return t.message.replace(`assets/upload.${ext}`, file);
  if (!MEDIA.has(t.file.kind)) return `${file} is not a picture, video or sound.`;
  const probed = await io.probe(t.file);
  if (probed) return probed.replace(`assets/upload.${ext}`, file);
  const typed = { ...t.file, path: assetPath(t.file.sha256, ext) };
  return { row: { path: typed.path, kind: typed.kind, mime: typed.mime, bytes: typed.bytes, sha256: typed.sha256 }, typed, read: data.length };
}

function fromOwnPack(ref: string, own: Map<string, PackFileRow[]>): PackFileRow | string {
  const m = PACK_REF.exec(ref);
  const row = m ? own.get(m[1])?.find((f) => f.path === m[2]) : undefined;
  if (!row) return 'A picture or video in these scenes belongs to a pack this workspace no longer has. Replace it first.';
  if (!MEDIA.has(row.kind)) return `${m?.[2] ?? 'A file'} is not a picture, video or sound.`;
  return { ...row, path: assetPath(row.sha256, extOf(row.path)) };
}

/** Why a reference cannot be in a pack, decided before anything is read: a link, or not one of Cue's file addresses. */
function kindProblem(ref: string): string | null {
  if (UPLOAD.test(ref) || PACK_REF.test(ref)) return null;
  return /^https:\/\//.test(ref) ? 'A pack keeps its own files: upload the picture or video instead of linking to it.' : 'A file in these scenes cannot go in a pack.';
}

/**
 * Every file the scenes and stinger use, as the new version's own files at
 * `@pack/<key>/assets/...`. Limits come first (security review 2026-12-04):
 * too many files is refused before anything is read, and a running byte total
 * stops at the pack's limit, each read capped at what is left, so no upload is
 * buffered, typed or probed past the budget. Nothing is stored here.
 */
export async function gatherMedia(refs: string[], ws: Id, key: string, io: BuildIo = storageIo): Promise<Gathered> {
  const unique = [...new Set(refs)];
  if (unique.length > PACK_LIMITS.maxFiles) return fail(TOO_MANY);
  for (const ref of unique) { const p = kindProblem(ref); if (p) return fail(p); }
  const own = await ownVersions(ws, unique);
  const map = new Map<string, string>();
  const rows = new Map<string, PackFileRow>();
  const fresh: TypedFile[] = [];
  let used = 0;
  for (const ref of unique) {
    const upload = UPLOAD.exec(ref);
    const r = upload ? await fromUpload(upload[1], io, PACK_LIMITS.maxTotalBytes - used) : fromOwnPack(ref, own);
    if (typeof r === 'string') return fail(r);
    const row = 'typed' in r ? r.row : r;
    if ('typed' in r) { used += r.read; if (!rows.has(row.path)) fresh.push(r.typed); } else if (!rows.has(row.path)) used += row.bytes;
    if (used > PACK_LIMITS.maxTotalBytes) return fail(TOO_BIG);
    rows.set(row.path, row);
    map.set(ref, `@pack/${key}/${row.path}`);
  }
  const all = [...rows.values()];
  if (all.length && await PackBlock.exists({ sha256: { $in: all.map((f) => f.sha256) } })) return fail('Cue has turned off a file in these scenes.');
  return { ok: true, map, rows: all, fresh };
}

/** The new files stored under the workspace (a file already there by its hash is written again, which is harmless). */
export async function storeFresh(ws: Id, fresh: TypedFile[], io: BuildIo = storageIo): Promise<void> {
  for (const f of fresh) await io.put(blobKey(String(ws), f.sha256), f.data, f.mime);
}
