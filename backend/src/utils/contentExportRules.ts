import type { WorkspaceRole } from './workspaceRoles';

/**
 * "Download all my content" (no lock-in), the rules only (no database or
 * files). services/contentExport/ applies them; pinned by
 * utils/__checks__/content-export-rules.check.ts.
 *
 * Patterns: Google Takeout (a background job, an email when it is ready,
 * the archive split into parts of a chosen size, links that expire after 7
 * days) and Notion's workspace export (owners export the whole workspace,
 * members their own pages).
 *
 * Path safety: every name inside an archive is built here from parts that
 * passed `safeSegment` (letters, digits, dot, dash, underscore; no leading
 * dot; no Windows device names; at most SEGMENT_MAX characters) joined by
 * '/', and `uniquePath` keeps two files from landing on the same name, case
 * ignored. Nothing a person typed can make a path that climbs out of the
 * folder it is unzipped into (zip slip).
 */

export const KEEP_DAYS = 7;
/** A part is closed before it would pass this size; Takeout's default is 2 GB. Kept under 4 GB, so no zip64. */
export const DEFAULT_PART_BYTES = 2 * 1024 ** 3;
/** Under the 65,535 entries a plain zip holds. */
export const MAX_ENTRIES_PER_PART = 60_000;
export const SEGMENT_MAX = 80;

export type ExportScope = 'mine' | 'workspace';
export const isExportScope = (v: unknown): v is ExportScope => v === 'mine' || v === 'workspace';

/** Owners export the workspace; everyone exports what they made themselves. */
export function canExport(scope: ExportScope, role: WorkspaceRole | null | undefined): boolean {
  return scope === 'mine' ? true : role === 'owner';
}

const DEVICE = /^(con|prn|aux|nul|com[0-9]|lpt[0-9])$/i;

/** One folder or file name, safe on every system and inside a zip. */
export function safeSegment(raw: unknown, fallback = 'untitled'): string {
  const base = typeof raw === 'string' ? raw.normalize('NFKD').replace(/[̀-ͯ]/g, '') : '';
  let s = base.replace(/[^A-Za-z0-9._ -]+/g, '-').replace(/\.{2,}/g, '.').replace(/\s+/g, '_').replace(/-{2,}/g, '-').replace(/_{2,}/g, '_');
  s = s.replace(/^[.\-_]+/, '').replace(/[.\s]+$/, '').slice(0, SEGMENT_MAX).replace(/[.\s]+$/, '');
  if (!s || s === '.' || s === '..') s = fallback;
  const stem = s.split('.')[0];
  return DEVICE.test(stem) ? `_${s}` : s;
}

/** The extension of a stored key or file name, lowercased, 1-5 letters or digits; `fallback` otherwise. */
export function extOf(name: string | undefined, fallback = 'bin'): string {
  const m = /\.([A-Za-z0-9]{1,5})$/.exec(name ?? '');
  return m ? m[1].toLowerCase() : fallback;
}

/** A full path from already-safe parts; throws on anything else, so a mistake fails loudly instead of writing a bad name. */
export function joinSafe(parts: string[]): string {
  for (const p of parts) {
    if (!p || p === '.' || p === '..' || p.startsWith('.') || !/^[A-Za-z0-9._-]+$/.test(p) || p.length > SEGMENT_MAX + 8) throw new Error(`Unsafe path part: ${JSON.stringify(p)}`);
  }
  return parts.join('/');
}

/** Reserves a path, adding " (2)" style numbers before the extension when it (case ignored) is taken. */
export function uniquePath(used: Set<string>, dir: string[], file: string): string {
  const dot = file.lastIndexOf('.');
  const stem = dot > 0 ? file.slice(0, dot) : file;
  const ext = dot > 0 ? file.slice(dot) : '';
  for (let n = 1; ; n++) {
    const name = n === 1 ? file : `${stem}-${n}${ext}`;
    const path = joinSafe([...dir, name]);
    if (!used.has(path.toLowerCase())) { used.add(path.toLowerCase()); return path; }
  }
}

export interface Sized { sizeBytes: number }

/**
 * Which part each file goes in (1-based), in order, or 0 for a file too big
 * for any part: those are offered as their own download links instead.
 * `reserve` is kept free in every part for the manifest and the read-me.
 */
export function planParts<T extends Sized>(files: T[], partBytes = DEFAULT_PART_BYTES, reserve = 0, maxEntries = MAX_ENTRIES_PER_PART): number[] {
  const room = Math.max(1, partBytes - reserve);
  const out: number[] = [];
  let part = 0; let bytes = 0; let entries = 0;
  for (const f of files) {
    if (f.sizeBytes > room) { out.push(0); continue; }
    if (part === 0 || bytes + f.sizeBytes > room || entries >= maxEntries) { part++; bytes = 0; entries = 0; }
    bytes += f.sizeBytes; entries++;
    out.push(part);
  }
  return out;
}

/** When a finished download stops working. */
export function expiresAt(readyAt: Date): Date {
  return new Date(readyAt.getTime() + KEEP_DAYS * 86_400_000);
}

/** The archive's file name for part `n` of `total` ("cue-content-2026-12-06-part-1-of-3.zip"). */
export function partName(createdAt: Date, n: number, total: number): string {
  const day = createdAt.toISOString().slice(0, 10);
  return total > 1 ? `cue-content-${day}-part-${n}-of-${total}.zip` : `cue-content-${day}.zip`;
}

/** Seconds a download link from the Settings page works; short, since the page asks for a new one on each click. */
export const LINK_SECONDS = 10 * 60;
