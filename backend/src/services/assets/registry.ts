import { stat } from 'fs/promises';
import { viewingAs } from '../../startup/readOnlyGuard';
import path from 'path';
import mongoose from 'mongoose';
import { Asset, AssetFolder, type AssetKind, type AssetSource, type IAsset } from '../../models/Asset';
import Background from '../../models/Background';
import { SoundFile } from '../../models/SoundFile';
import { logger } from '../../utils/logger';
import { listKeys } from '../r2Service';
import { planFor, storageBytes } from '../usage';
import { ownerKey, ownerScope, type AssetOwner } from './owner';
import { editorSoundSrcOf, kindOfFile, mimeOfFile, sceneSrcOf } from './rules';
import { forgetUsage, usageMap } from './usage';
import { usagesOf, type Usage } from './usageScan';

/**
 * The library's rows: an upload anywhere in Cue registers one (register), files uploaded before the
 * library existed are found by reading what the owner's setups, brands, edits and sound lists point at
 * (discover), and the list answers each row with how many places use it.
 */

export interface NewAsset {
  src: string; kind: AssetKind; name: string; sizeBytes: number; mime?: string; source: AssetSource;
  soundId?: mongoose.Types.ObjectId; backgroundId?: mongoose.Types.ObjectId; tags?: string[];
}

/** Adds a file to the owner's library (no-op when the address is already there). Never throws: an upload must not fail over its library row. */
export async function registerAsset(owner: AssetOwner, a: NewAsset): Promise<IAsset | null> {
  try {
    const row = await Asset.findOneAndUpdate(
      { ...ownerScope(owner), src: a.src },
      { $setOnInsert: { ...ownerScope(owner), src: a.src, kind: a.kind, name: a.name.slice(0, 120) || 'Untitled', sizeBytes: Math.max(0, a.sizeBytes), mime: a.mime ?? mimeOfFile(a.src), source: a.source, tags: a.tags ?? [], folderId: null, copies: [], ...(a.soundId ? { soundId: a.soundId } : {}), ...(a.backgroundId ? { backgroundId: a.backgroundId } : {}) } },
      { upsert: true, new: true },
    );
    forgetUsage(owner);
    return row;
  } catch (error) {
    logger.warn('Asset library: could not register an upload', { src: a.src, error: (error as Error).message });
    return null;
  }
}

const DISCOVER_EVERY_MS = 10 * 60_000;
const discovered = new Map<string, number>();
const KIND_WORD: Record<AssetKind, string> = { image: 'Picture', video: 'Video', sound: 'Sound', model: '3D model' };

async function storedSize(file: string): Promise<number> {
  try { return (await listKeys(`uploads/setup-assets/${file}`)).find((k) => k.key.endsWith(file))?.size ?? 0; } catch { return 0; }
}

async function localSize(src: string): Promise<number> {
  const name = path.basename(src);
  if (!/^[\w.-]+$/.test(name)) return 0;
  try { return (await stat(path.join(process.cwd(), 'uploads', 'backgrounds', name))).size; } catch { return 0; }
}

/** Editor sounds and studio backgrounds the owner already has, as library rows. */
async function discoverOwnRows(owner: AssetOwner, known: Set<string>): Promise<void> {
  const [sounds, backgrounds] = await Promise.all([
    SoundFile.find(ownerScope(owner)).select('file name mime sizeBytes').lean<Array<{ _id: mongoose.Types.ObjectId; file: string; name: string; mime: string; sizeBytes: number }>>(),
    Background.find(ownerScope(owner)).select('url name').lean<Array<{ _id: mongoose.Types.ObjectId; url: string; name: string }>>(),
  ]);
  for (const s of sounds) {
    const src = `/api/setups/assets/${s.file}`;
    if (!known.has(src)) await registerAsset(owner, { src, kind: 'sound', name: s.name, sizeBytes: s.sizeBytes, mime: s.mime, source: 'editor', soundId: s._id });
  }
  for (const b of backgrounds) {
    if (!known.has(b.url) && b.url.startsWith('/uploads/backgrounds/')) await registerAsset(owner, { src: b.url, kind: 'image', name: b.name, sizeBytes: await localSize(b.url), source: 'background', backgroundId: b._id });
  }
}

/** Files referred to by the owner's documents with no library row yet ("found"), named after the first place using them. */
async function discoverReferenced(owner: AssetOwner, known: Set<string>): Promise<void> {
  const map = await usageMap(owner);
  for (const [src, usages] of map) {
    if (known.has(src) || !src.startsWith('/api/setups/assets/')) continue;
    const file = src.slice('/api/setups/assets/'.length);
    const kind = kindOfFile(file);
    if (!kind) continue;
    const first: Usage | undefined = usages[0];
    await registerAsset(owner, { src, kind, name: first ? `${KIND_WORD[kind]} from ${first.name}` : KIND_WORD[kind], sizeBytes: await storedSize(file), source: 'found' });
  }
}

/** Brings files uploaded before the library existed into it, at most every ten minutes per owner. */
export async function discoverAssets(owner: AssetOwner, now = Date.now()): Promise<void> {
  const key = ownerKey(owner);
  if (now - (discovered.get(key) ?? 0) < DISCOVER_EVERY_MS) return;
  discovered.set(key, now);
  try {
    const rows = await Asset.find(ownerScope(owner)).select('src copies').lean<Array<{ src: string; copies?: string[] }>>();
    const known = new Set(rows.flatMap((r) => [r.src, ...(r.copies ?? [])]));
    await discoverOwnRows(owner, known);
    await discoverReferenced(owner, known);
  } catch (error) {
    logger.warn('Asset library: discovery failed', { error: (error as Error).message });
  }
}

export interface AssetView {
  id: string; name: string; kind: AssetKind; src: string; preview: string; sceneSrc: string | null;
  mime: string; sizeBytes: number; folderId: string | null; tags: string[]; source: AssetSource; createdAt: string; usedIn: number;
}

type AssetLean = Pick<IAsset, 'name' | 'kind' | 'src' | 'copies' | 'mime' | 'sizeBytes' | 'folderId' | 'tags' | 'source' | 'createdAt'> & { _id: mongoose.Types.ObjectId };

export const srcsOf = (a: { src: string; copies?: string[] }): string[] => [a.src, ...(a.copies ?? [])];

/** What the browser can load to show or play it: the public scene address, a background, or the editor's owner-only sound route. */
export function previewOf(a: { src: string; copies?: string[] }): string {
  const all = srcsOf(a);
  const scene = sceneSrcOf(all);
  if (scene) return scene;
  if (a.src.startsWith('/uploads/backgrounds/')) return a.src;
  const sound = editorSoundSrcOf(all);
  return sound ? `/api/edit-sounds/file/${sound.slice('/api/setups/assets/'.length)}` : a.src;
}

export function assetView(a: AssetLean, usedIn: number): AssetView {
  return {
    id: String(a._id), name: a.name, kind: a.kind, src: a.src, preview: previewOf(a), sceneSrc: sceneSrcOf(srcsOf(a)),
    mime: a.mime, sizeBytes: a.sizeBytes, folderId: a.folderId ? String(a.folderId) : null, tags: a.tags ?? [], source: a.source,
    createdAt: (a.createdAt instanceof Date ? a.createdAt : new Date(a.createdAt)).toISOString(), usedIn,
  };
}

export interface StorageView { libraryBytes: number; accountBytes: number; limitBytes: number; plan: string }

/** Library bytes, and everything the account stores (recordings plus library) against the plan's storage. */
export async function storageOf(owner: AssetOwner, libraryBytes: number): Promise<StorageView> {
  const id = String(owner.userId);
  const [plan, trackBytes] = await Promise.all([planFor(id), storageBytes(id)]);
  return { libraryBytes, accountBytes: trackBytes + libraryBytes, limitBytes: plan.storageGb * 1e9, plan: plan.name };
}

/** Every library row's bytes, the hidden 3D models included: what the library adds to the account's storage. */
export async function libraryBytes(owner: AssetOwner): Promise<number> {
  const [row] = await Asset.aggregate<{ bytes: number }>([
    { $match: ownerScope(owner) },
    { $group: { _id: null, bytes: { $sum: { $ifNull: ['$sizeBytes', 0] } } } },
  ]);
  return row?.bytes ?? 0;
}

const MAX_LIST = 2000;

/** Every row, folder and the storage line, for the Assets view and the pickers. */
export async function listLibrary(owner: AssetOwner) {
  // Discovery registers files as rows; staff "view as" reads list what is already registered.
  if (!viewingAs()) await discoverAssets(owner);
  const [rows, folders, map] = await Promise.all([
    Asset.find(ownerScope(owner)).sort({ createdAt: -1 }).limit(MAX_LIST).lean<AssetLean[]>(),
    AssetFolder.find(ownerScope(owner)).sort({ name: 1 }).lean<Array<{ _id: mongoose.Types.ObjectId; name: string; parentId: mongoose.Types.ObjectId | null }>>(),
    usageMap(owner),
  ]);
  // 3D models are counted in storage but not offered in the library's pickers (they are only for the 3D source).
  const assets = rows.filter((a) => a.kind !== 'model').map((a) => assetView(a, usagesOf(srcsOf(a), map).length));
  const storage = await storageOf(owner, await libraryBytes(owner));
  return { assets, folders: folders.map((f) => ({ id: String(f._id), name: f.name, parentId: f.parentId ? String(f.parentId) : null })), storage };
}
