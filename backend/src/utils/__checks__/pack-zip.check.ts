// Standalone check: the show pack archive reader against a malicious-zip corpus (utils/packZip.ts,
// docs/THEME_PACKS.md 3.3).
//
//   run (from backend/):  npx tsx src/utils/__checks__/pack-zip.check.ts
//
// Every archive here is built in memory. Refused: zip-slip (`..`), absolute paths, drive letters,
// backslashes, control characters, symlinks, encrypted entries, unknown compression, zip64 markers,
// split archives, a local header that disagrees with the index, a bad checksum, a deflate stream that
// inflates past its declared size, zip bombs (per-file and overall ratio), files over 15 MB, more than
// 400 files, packs over 50 MB, two names that differ only by case, too-deep nesting, and an empty pack.
// Accepted: a plain pack, a deflated pack, and directories (skipped). Needs nothing running.

import { crc32, deflateRawSync } from 'zlib';
import { cleanName, readPackZip, writeStoredZip, PACK_LIMITS, type ZipLimits } from '../packZip';

let failed = 0;
const t = (name: string, ok: boolean, extra = ''): void => {
  if (!ok) failed++;
  process.stdout.write(`${ok ? 'ok   ' : 'FAIL '}${name}${extra ? `  ${extra}` : ''}\n`);
};

const txt = (s: string) => Buffer.from(s, 'utf8');
const stored = (path: string, data = txt('x'), mode?: number) => writeStoredZip([{ path, data, ...(mode !== undefined ? { mode } : {}) }]);
const refused = (name: string, buf: Buffer, re?: RegExp, limits?: ZipLimits) => {
  const r = readPackZip(buf, limits);
  t(name, !r.ok && (!re || re.test(r.message)), r.ok ? 'was accepted' : r.message);
};

/** One deflated entry with the declared sizes and flags given (for lies about sizes and encryption). */
function deflated(path: string, data: Buffer, opts: { usize?: number; flags?: number; method?: number; crc?: number } = {}): Buffer {
  const comp = deflateRawSync(data);
  const name = Buffer.from(path);
  const crc = opts.crc ?? (crc32(data) >>> 0);
  const usize = opts.usize ?? data.length;
  const method = opts.method ?? 8;
  const loc = Buffer.alloc(30);
  loc.writeUInt32LE(0x04034b50, 0); loc.writeUInt16LE(20, 4); loc.writeUInt16LE(opts.flags ?? 0, 6); loc.writeUInt16LE(method, 8);
  loc.writeUInt32LE(crc, 14); loc.writeUInt32LE(comp.length, 18); loc.writeUInt32LE(usize, 22); loc.writeUInt16LE(name.length, 26);
  const cen = Buffer.alloc(46);
  cen.writeUInt32LE(0x02014b50, 0); cen.writeUInt16LE((3 << 8) | 20, 4); cen.writeUInt16LE(20, 6); cen.writeUInt16LE(opts.flags ?? 0, 8); cen.writeUInt16LE(method, 10);
  cen.writeUInt32LE(crc, 16); cen.writeUInt32LE(comp.length, 20); cen.writeUInt32LE(usize, 24); cen.writeUInt16LE(name.length, 28);
  cen.writeUInt32LE((0o100644 << 16) >>> 0, 38); cen.writeUInt32LE(0, 42);
  const body = Buffer.concat([loc, name, comp]);
  const cenBuf = Buffer.concat([cen, name]);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(1, 8); end.writeUInt16LE(1, 10); end.writeUInt32LE(cenBuf.length, 12); end.writeUInt32LE(body.length, 16);
  return Buffer.concat([body, cenBuf, end]);
}

// Accepted
const ok = readPackZip(writeStoredZip([{ path: 'pack.json', data: txt('{}') }, { path: 'code/a.js', data: txt('export const a = 1;') }]));
t('a plain pack is read', ok.ok && ok.files.length === 2 && ok.files[1].path === 'code/a.js');
const okDeflate = readPackZip(deflated('theme.json', txt('{"id":"x"}'.repeat(50))));
t('a deflated entry is read and checked', okDeflate.ok && okDeflate.files[0].data.toString().startsWith('{"id":"x"}'));
const withDir = readPackZip(writeStoredZip([{ path: 'scenes/', data: Buffer.alloc(0), mode: 0o040755 }, { path: 'scenes/a.js', data: txt('x') }]));
t('directories are skipped, not refused', withDir.ok && withDir.files.length === 1 && withDir.skippedDirs === 1);
t('./ parts are dropped from names', cleanName('./a/./b.js').ok && (cleanName('./a/./b.js') as { path: string }).path === 'a/b.js');

// Names (zip-slip and friends)
refused('zip-slip ../ is refused', stored('../evil.js'), /outside the pack/);
refused('zip-slip in the middle is refused', stored('assets/../../etc/passwd'), /outside the pack/);
refused('an absolute path is refused', stored('/etc/passwd'), /absolute/);
refused('a drive letter is refused', stored('C:/Windows/x.js'), /absolute/);
refused('a backslash path is refused', stored('assets\\..\\evil.js'), /backslash/);
refused('a control character in a name is refused', stored('a\u0007.js'), /control/);
refused('odd characters in a name are refused', stored('a b$.js'), /characters/);
refused('a name of dots is refused', stored('a/.../b.js'), /characters/);
refused('nesting deeper than 8 is refused', stored('a/b/c/d/e/f/g/h/i.js'), /deep/);
refused('two names differing only by case are refused', writeStoredZip([{ path: 'A.js', data: txt('1') }, { path: 'a.js', data: txt('2') }]), /twice/);

// Entry kinds
refused('a symlink is refused', stored('link.js', txt('/etc/passwd'), 0o120777), /symbolic link/);
refused('a device or fifo is refused', stored('fifo', txt(''), 0o010644), /not a plain file/);
refused('an encrypted entry is refused', deflated('a.js', txt('x'), { flags: 1 }), /encrypted/);
refused('an unknown compression method is refused', deflated('a.js', txt('x'), { method: 14 }), /compression/);

// Damage and lies
const bad = Buffer.from(stored('a.js', txt('hello')));
bad.write('b', 30); // the local header's name no longer matches the index
refused('a local header that disagrees with the index is refused', bad, /does not match/);
refused('a wrong checksum is refused', deflated('a.js', txt('hello world'), { crc: 1234 }), /checksum/);
refused('inflating past the declared size is refused', deflated('a.js', Buffer.alloc(200_000, 0x41), { usize: 100 }), /could not be unpacked|damaged/);
refused('not a zip at all is refused', txt('just text'), /not a zip/);
const z64 = Buffer.from(stored('a.js'));
z64.writeUInt32LE(0xffffffff, z64.length - 22 + 16);
refused('a zip64 marker is refused', z64, /zip64/);
const split = Buffer.from(stored('a.js'));
split.writeUInt16LE(1, split.length - 22 + 4);
refused('a split archive is refused', split, /Split/);

// Bombs and limits
refused('a per-file zip bomb (ratio) is refused', deflated('bomb.js', Buffer.alloc(8 * 1024 * 1024, 0)), /zip bomb/);
const small: ZipLimits = { ...PACK_LIMITS, maxFileBytes: 1000, maxTotalBytes: 3000, maxFiles: 3 };
refused('a file over the per-file limit is refused', stored('big.js', Buffer.alloc(1001, 0x61)), /larger than/, small);
refused('more files than allowed are refused', writeStoredZip([1, 2, 3, 4].map((i) => ({ path: `f${i}.js`, data: txt('x') }))), /at most/, small);
refused('more bytes in all than allowed are refused', writeStoredZip([1, 2, 3].map((i) => ({ path: `f${i}.js`, data: Buffer.alloc(900, 0x61) }))), /larger than|up to/, { ...small, maxTotalBytes: 2000 });
refused('an archive over the pack limit is refused', Buffer.alloc(3001), /up to/, small);
refused('an empty pack is refused', writeStoredZip([{ path: 'empty/', data: Buffer.alloc(0), mode: 0o040755 }]), /empty/);
const realLimits = PACK_LIMITS.maxFiles === 400 && PACK_LIMITS.maxFileBytes === 15 * 1024 * 1024 && PACK_LIMITS.maxTotalBytes === 50 * 1024 * 1024;
t('the limits are 400 files, 15 MB per file, 50 MB per pack', realLimits);

process.stdout.write(failed ? `\n${failed} FAILED\n` : '\nall passed\n');
process.exit(failed ? 1 : 0);
