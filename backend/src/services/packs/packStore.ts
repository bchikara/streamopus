import mongoose from 'mongoose';
import { PackBlock, ShowPack, ShowPackVersion, type IShowPackVersion } from '../../models/ShowPack';
import { getSmallObject } from '../r2Service';
import { PACK_LIMITS } from '../../utils/packZip';

/**
 * What the pack origin (services/packs/origin.ts) may serve: a version found
 * by its key, only while it is active, its pack is on in the workspace, and
 * no file or the archive is blocked by Cue staff. Answers are kept for a few
 * seconds, so a takedown reaches every renderer within CACHE_MS even on
 * another process; this process forgets at once.
 */

const CACHE_MS = 5000;
const MAX_CACHED_BYTES = 200 * 1024 * 1024;

export interface Served { version: IShowPackVersion; files: Map<string, { mime: string; sha256: string; bytes: number }> }

const keys = new Map<string, { at: number; served: Served | null }>();
const blobs = new Map<string, Buffer>();
let cachedBytes = 0;

export function forgetKeys(list: string[]): void {
  for (const k of list) keys.delete(k);
}

async function lookup(key: string): Promise<Served | null> {
  const version = await ShowPackVersion.findOne({ key });
  if (!version || version.status !== 'active') return null;
  const pack = await ShowPack.findById(version.packId).select('status').lean<{ status: string; _id: mongoose.Types.ObjectId }>();
  if (!pack || pack.status !== 'active') return null;
  if (await PackBlock.exists({ sha256: { $in: [version.archiveSha256, ...version.files.map((f) => f.sha256)] } })) return null;
  return { version, files: new Map(version.files.map((f) => [f.path, { mime: f.mime, sha256: f.sha256, bytes: f.bytes }])) };
}

/** The servable version for a key, or null (unknown, pending, turned off, removed or blocked). */
export async function resolveKey(key: string): Promise<Served | null> {
  if (!/^[0-9a-f]{32}$/.test(key)) return null;
  const hit = keys.get(key);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.served;
  const served = await lookup(key);
  keys.set(key, { at: Date.now(), served });
  if (keys.size > 5000) keys.delete(keys.keys().next().value as string);
  return served;
}

/** A stored file's bytes, kept in memory (most recently used) up to 200 MB. */
export async function readBlob(storageKey: string): Promise<Buffer | null> {
  const hit = blobs.get(storageKey);
  if (hit) { blobs.delete(storageKey); blobs.set(storageKey, hit); return hit; }
  const data = await getSmallObject(storageKey, PACK_LIMITS.maxFileBytes);
  if (!data) return null;
  blobs.set(storageKey, data);
  cachedBytes += data.length;
  while (cachedBytes > MAX_CACHED_BYTES && blobs.size > 1) {
    const [oldest, b] = blobs.entries().next().value as [string, Buffer];
    blobs.delete(oldest);
    cachedBytes -= b.length;
  }
  return data;
}
