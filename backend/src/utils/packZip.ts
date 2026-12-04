import { crc32, inflateRawSync } from 'zlib';

/**
 * A safe reader for show pack archives (`.cuepack`, or a theme folder zipped
 * by the browser), docs/THEME_PACKS.md 3.3. Pure: bytes in, files or a refusal
 * out. Written here instead of a general zip library so every rule is ours and
 * checked (utils/__checks__/pack-zip.check.ts):
 * - only the central directory is trusted for the list, and each local header
 *   must agree with it (name, method, sizes), so a file cannot hide in a gap;
 * - no symlinks (Unix mode in the external attributes), no encryption, no
 *   zip64, no methods other than stored and deflate;
 * - names: relative, no `..`, no backslash, no drive letter, no control
 *   characters, only [A-Za-z0-9_.-/], at most 8 parts, no two names that
 *   differ only by case (zip-slip and case-folding overwrites);
 * - limits: files, bytes per file, bytes in all, and a compression-ratio cap
 *   per file and overall (zip bombs). Inflate is capped at the declared size,
 *   and the CRC must match.
 * Nested archives are refused later, by content (utils/packFiles.ts).
 */

export interface ZipLimits { maxFiles: number; maxFileBytes: number; maxTotalBytes: number; maxRatio: number }
export const PACK_LIMITS: ZipLimits = { maxFiles: 400, maxFileBytes: 15 * 1024 * 1024, maxTotalBytes: 50 * 1024 * 1024, maxRatio: 100 };

export interface ZipFile { path: string; data: Buffer }
export type ZipResult = { ok: true; files: ZipFile[]; skippedDirs: number } | { ok: false; message: string; file?: string };

const EOCD = 0x06054b50;
const CEN = 0x02014b50;
const LOC = 0x04034b50;
const S_IFMT = 0o170000;
const S_IFLNK = 0o120000;
const S_IFREG = 0o100000;
const S_IFDIR = 0o040000;
const MB = 1024 * 1024;

const fail = (message: string, file?: string): ZipResult => ({ ok: false, message, ...(file ? { file } : {}) });

/** A clean relative path, or why the name is refused. */
export function cleanName(raw: string): { ok: true; path: string } | { ok: false; why: string } {
  if (!raw) return { ok: false, why: 'has an empty name' };
  if (/[\u0000-\u001f\u007f]/.test(raw)) return { ok: false, why: 'has a control character in its name' };
  if (raw.includes('\\')) return { ok: false, why: 'uses a backslash in its path' };
  if (raw.startsWith('/') || /^[A-Za-z]:/.test(raw)) return { ok: false, why: 'has an absolute path' };
  const parts = raw.split('/');
  if (parts.some((p) => p === '..')) return { ok: false, why: 'points outside the pack (..)' };
  const kept = parts.filter((p) => p !== '' && p !== '.');
  if (!kept.length) return { ok: false, why: 'has an empty name' };
  if (kept.length > 8) return { ok: false, why: 'is nested too deep' };
  if (kept.some((p) => !/^[\w.-]{1,100}$/.test(p) || /^\.+$/.test(p))) return { ok: false, why: 'has a name with characters a pack cannot use' };
  return { ok: true, path: kept.join('/') };
}

function findEocd(buf: Buffer): number {
  const stop = Math.max(0, buf.length - 22 - 0xffff);
  for (let i = buf.length - 22; i >= stop; i--) if (buf.readUInt32LE(i) === EOCD) return i;
  return -1;
}

interface Entry { name: string; method: number; flags: number; crc: number; csize: number; usize: number; offset: number; mode: number; isDir: boolean }

function readEntries(buf: Buffer, limits: ZipLimits): Entry[] | ZipResult {
  const e = findEocd(buf);
  if (e < 0) return fail('This is not a zip file.');
  const count = buf.readUInt16LE(e + 10);
  const size = buf.readUInt32LE(e + 12);
  const start = buf.readUInt32LE(e + 16);
  if (count === 0xffff || size === 0xffffffff || start === 0xffffffff) return fail('Large (zip64) archives are not accepted. A pack is at most 50 MB.');
  if (buf.readUInt16LE(e + 4) !== 0 || buf.readUInt16LE(e + 8) !== count) return fail('Split or multi-part archives are not accepted.');
  if (count > limits.maxFiles * 2) return fail(`A pack holds at most ${limits.maxFiles} files.`);
  if (start + size > e) return fail('This zip file is damaged.');
  const out: Entry[] = [];
  let p = start;
  for (let i = 0; i < count; i++) {
    if (p + 46 > buf.length || buf.readUInt32LE(p) !== CEN) return fail('This zip file is damaged.');
    const nameLen = buf.readUInt16LE(p + 28), extraLen = buf.readUInt16LE(p + 30), commentLen = buf.readUInt16LE(p + 32);
    const madeBy = buf.readUInt16LE(p + 4) >> 8;
    const external = buf.readUInt32LE(p + 38);
    const name = buf.subarray(p + 46, p + 46 + nameLen).toString('utf8');
    // Unix (3) and macOS (19) put the file mode in the high 16 bits.
    const mode = madeBy === 3 || madeBy === 19 ? external >>> 16 : 0;
    const isDir = name.endsWith('/') || (mode & S_IFMT) === S_IFDIR || (external & 0x10) !== 0;
    out.push({ name, flags: buf.readUInt16LE(p + 8), method: buf.readUInt16LE(p + 10), crc: buf.readUInt32LE(p + 16), csize: buf.readUInt32LE(p + 20), usize: buf.readUInt32LE(p + 24), offset: buf.readUInt32LE(p + 42), mode, isDir });
    p += 46 + nameLen + extraLen + commentLen;
  }
  return out;
}

function entryRefusal(en: Entry, limits: ZipLimits): string | null {
  const type = en.mode & S_IFMT;
  if (type === S_IFLNK) return 'is a symbolic link';
  if (en.mode && type !== S_IFREG && type !== S_IFDIR && type !== 0) return 'is not a plain file';
  if (en.flags & 0x1) return 'is encrypted';
  if (en.method !== 0 && en.method !== 8) return 'uses a compression Cue does not accept';
  if (en.csize === 0xffffffff || en.usize === 0xffffffff) return 'is too large';
  if (en.usize > limits.maxFileBytes) return `is larger than ${Math.round(limits.maxFileBytes / MB)} MB`;
  if (en.method === 0 && en.csize !== en.usize) return 'is damaged';
  if (en.usize > MB && en.usize / Math.max(1, en.csize) > limits.maxRatio) return 'is compressed suspiciously well (a zip bomb)';
  return null;
}

function readData(buf: Buffer, en: Entry): Buffer | string {
  const o = en.offset;
  if (o + 30 > buf.length || buf.readUInt32LE(o) !== LOC) return 'is damaged';
  const nameLen = buf.readUInt16LE(o + 26), extraLen = buf.readUInt16LE(o + 28);
  if (buf.subarray(o + 30, o + 30 + nameLen).toString('utf8') !== en.name) return 'does not match the archive index';
  if (buf.readUInt16LE(o + 8) !== en.method) return 'does not match the archive index';
  const from = o + 30 + nameLen + extraLen;
  if (from + en.csize > buf.length) return 'is damaged';
  const raw = buf.subarray(from, from + en.csize);
  let data: Buffer;
  if (en.method === 0) data = Buffer.from(raw);
  else {
    try { data = inflateRawSync(raw, { maxOutputLength: Math.max(1, en.usize) }); } catch { return 'could not be unpacked (damaged or larger than it says)'; }
  }
  if (data.length !== en.usize) return 'is damaged';
  if ((crc32(data) >>> 0) !== en.crc) return 'is damaged (checksum)';
  return data;
}

/** Unpacks an archive under the limits; the first problem refuses the whole pack. */
export function readPackZip(buf: Buffer, limits: ZipLimits = PACK_LIMITS): ZipResult {
  if (buf.length > limits.maxTotalBytes) return fail(`A pack can be up to ${Math.round(limits.maxTotalBytes / MB)} MB.`);
  const entries = readEntries(buf, limits);
  if (!Array.isArray(entries)) return entries;
  const files: ZipFile[] = [];
  const seen = new Set<string>();
  let total = 0, packed = 0, skippedDirs = 0;
  for (const en of entries) {
    const name = cleanName(en.name);
    if (!name.ok) return fail(`A file ${name.why}.`, en.name.slice(0, 120));
    const why = entryRefusal(en, limits);
    if (why) return fail(`${name.path} ${why}.`, name.path);
    if (en.isDir) { if (en.usize > 0) return fail(`${name.path} is damaged.`, name.path); skippedDirs++; continue; }
    const key = name.path.toLowerCase();
    if (seen.has(key)) return fail(`${name.path} is in the pack twice.`, name.path);
    seen.add(key);
    if (files.length >= limits.maxFiles) return fail(`A pack holds at most ${limits.maxFiles} files.`);
    total += en.usize;
    packed += en.csize;
    if (total > limits.maxTotalBytes) return fail(`Unpacked, this pack is larger than ${Math.round(limits.maxTotalBytes / MB)} MB.`);
    const data = readData(buf, en);
    if (typeof data === 'string') return fail(`${name.path} ${data}.`, name.path);
    files.push({ path: name.path, data });
  }
  if (total > 4 * MB && total / Math.max(1, packed) > limits.maxRatio) return fail('This pack is compressed suspiciously well (a zip bomb).');
  if (!files.length) return fail('This pack is empty.');
  return { ok: true, files, skippedDirs };
}

/** Writes a stored (uncompressed) zip: tests and the converter's checks build archives with it. */
export function writeStoredZip(files: Array<{ path: string; data: Buffer; mode?: number }>): Buffer {
  const locals: Buffer[] = [];
  const cens: Buffer[] = [];
  let offset = 0;
  for (const f of files) {
    const name = Buffer.from(f.path, 'utf8');
    const crc = crc32(f.data) >>> 0;
    const loc = Buffer.alloc(30);
    loc.writeUInt32LE(LOC, 0); loc.writeUInt16LE(20, 4); loc.writeUInt16LE(0x0800, 6); loc.writeUInt16LE(0, 8);
    loc.writeUInt32LE(crc, 14); loc.writeUInt32LE(f.data.length, 18); loc.writeUInt32LE(f.data.length, 22); loc.writeUInt16LE(name.length, 26);
    const cen = Buffer.alloc(46);
    cen.writeUInt32LE(CEN, 0); cen.writeUInt16LE((3 << 8) | 20, 4); cen.writeUInt16LE(20, 6); cen.writeUInt16LE(0x0800, 8);
    cen.writeUInt32LE(crc, 16); cen.writeUInt32LE(f.data.length, 20); cen.writeUInt32LE(f.data.length, 24); cen.writeUInt16LE(name.length, 28);
    cen.writeUInt32LE(((f.mode ?? S_IFREG | 0o644) << 16) >>> 0, 38); cen.writeUInt32LE(offset, 42);
    locals.push(loc, name, f.data);
    cens.push(cen, name);
    offset += 30 + name.length + f.data.length;
  }
  const cenBuf = Buffer.concat(cens);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(EOCD, 0); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(cenBuf.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cenBuf, end]);
}
