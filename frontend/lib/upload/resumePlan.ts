/**
 * Picking a stopped upload up again after a reload: how the file is cut into
 * parts, which parts the server already holds, and whether a file the person
 * chose again is the same file (name, size, last modified, and a hash of its
 * first and last MB, so a different file of the same name is never glued onto
 * someone's half upload). The server keeps the upload for 7 days after its last
 * part (backend services/multipartResume/resumable.ts). Pure apart from hashing, which
 * uses Web Crypto (also in Node), so lib/upload/__checks__ runs it.
 */

export const DEFAULT_PART_SIZE = 5 * 1024 * 1024;
const MB = 1024 * 1024;

export interface PartRange { partNumber: number; start: number; end: number }

/** The parts of a file of `size` bytes cut every `partSize` bytes (part numbers from 1). */
export function partLayout(size: number, partSize = DEFAULT_PART_SIZE): PartRange[] {
  const count = Math.max(1, Math.ceil(size / partSize));
  return Array.from({ length: count }, (_, i) => ({ partNumber: i + 1, start: i * partSize, end: Math.min(size, (i + 1) * partSize) }));
}

export interface ResumePlan { todo: number[]; done: number[]; doneBytes: number }

/**
 * Which parts still need sending. A part the server holds counts only when its
 * size is the one this file's layout expects; anything else is sent again.
 */
export function planResume(size: number, partSize: number, held: ReadonlyArray<{ partNumber: number; size: number }>): ResumePlan {
  const layout = partLayout(size, partSize);
  const sizes = new Map(held.map((p) => [p.partNumber, p.size]));
  const todo: number[] = [];
  const done: number[] = [];
  let doneBytes = 0;
  for (const p of layout) {
    if (sizes.get(p.partNumber) === p.end - p.start) { done.push(p.partNumber); doneBytes += p.end - p.start; } else todo.push(p.partNumber);
  }
  return { todo, done, doneBytes };
}

/** "lm:<lastModified>;h:<sha256 hex>", as the server stores it. */
export function fingerprintText(lastModified: number, hashHex: string): string {
  return `lm:${Math.max(0, Math.floor(lastModified))};h:${hashHex}`;
}

export function parseFingerprint(text: string | null | undefined): { lastModified: number; hash: string } | null {
  const m = /^lm:(\d{1,16});h:([0-9a-f]{64})$/.exec(text ?? '');
  return m ? { lastModified: Number(m[1]), hash: m[2] } : null;
}

const toHex = (buf: ArrayBuffer): string => Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, '0')).join('');

/** SHA-256 of the file's first MB and last MB (the whole file when it is 2 MB or less). */
export async function edgeHash(file: Blob): Promise<string> {
  const parts = file.size <= 2 * MB ? [file] : [file.slice(0, MB), file.slice(file.size - MB)];
  const bytes = new Uint8Array(await new Blob(parts).arrayBuffer());
  return toHex(await crypto.subtle.digest('SHA-256', bytes));
}

export async function fileFingerprint(file: File): Promise<string> {
  return fingerprintText(file.lastModified, await edgeHash(file));
}

export interface PausedLike { uploadId: string; fileName: string; fileSize: number; fingerprint: string | null }
export interface PickedFile { name: string; size: number; lastModified: number }

export type MatchResult<T> = { upload: T } | { upload: null; reason: 'none' | 'changed' };

/**
 * The stopped upload a re-picked file continues, if any. Name and size find the
 * candidates; last modified and the edge hash must then agree. `changed`: a
 * file of that name and size, but a different file (edited, or another one).
 */
export function matchPicked<T extends PausedLike>(paused: readonly T[], file: PickedFile, hash: string, taken: ReadonlySet<string> = new Set()): MatchResult<T> {
  const named = paused.filter((p) => !taken.has(p.uploadId) && p.fileName === file.name && p.fileSize === file.size);
  if (!named.length) return { upload: null, reason: 'none' };
  const same = named.find((p) => {
    const fp = parseFingerprint(p.fingerprint);
    return fp !== null && fp.lastModified === Math.floor(file.lastModified) && fp.hash === hash;
  });
  return same ? { upload: same } : { upload: null, reason: 'changed' };
}
