// Standalone check for "Download all my content" rules and the zip writer (utils/contentExportRules.ts,
// utils/zipWriter.ts).
//
//   run (from backend/):  npx tsx src/utils/__checks__/content-export-rules.check.ts
//
// Asserts: path safety (hostile names never climb out, never hide as dot files, never use Windows device
// names, never carry non-ASCII or control characters; joinSafe refuses anything unsafe; two files never
// share a name, case ignored), part planning (sizes, entry caps, files too big become links), who may
// export what, file names and expiry; then writes a real zip with the writer and reads it back with the
// strict pack reader (utils/packZip.ts): names, contents and CRCs match, and the writer refuses unsafe or
// duplicate names.

import os from 'os';
import path from 'path';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs';
import { DEFAULT_PART_BYTES, KEEP_DAYS, canExport, expiresAt, extOf, isExportScope, joinSafe, partName, planParts, safeSegment, uniquePath } from '../contentExportRules';
import { ZipFileWriter, checkEntryName } from '../zipWriter';
import { cleanName, readPackZip } from '../packZip';

let failed = 0;
const t = (name: string, ok: boolean): void => {
  if (!ok) failed++;
  process.stdout.write(`${ok ? 'ok   ' : 'FAIL '}${name}\n`);
};
const throws = (fn: () => unknown): boolean => { try { fn(); return false; } catch { return true; } };

const HOSTILE = ['../../etc/passwd', '..', '.', '.env', '/abs/path', 'C:\\Windows\\x', 'a/b\\c', 'CON', 'nul.txt', 'com1', 'ok\u0000name', 'tab\tname', 'Ünïcødé ✨ tïtle', '', '   ', '....', '-rf', 'x'.repeat(500), 'a\nb'];
for (const raw of HOSTILE) {
  const s = safeSegment(raw);
  const clean = cleanName(s);
  t(`safeSegment(${JSON.stringify(raw).slice(0, 24)}) is one safe part: ${JSON.stringify(s).slice(0, 30)}`,
    clean.ok && !s.includes('/') && !s.startsWith('.') && s !== '..' && /^[A-Za-z0-9._-]+$/.test(s) && s.length <= 80 && !/^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(s));
}
t('accents are kept as letters', safeSegment('Café Señor') === 'Cafe_Senor');
t('a normal name reads the same', safeSegment('Episode 12 - Intro.mp4') === 'Episode_12_-_Intro.mp4');
t('empty names get the fallback', safeSegment('', 'take') === 'take' && safeSegment(null) === 'untitled');
t('joinSafe refuses ..', throws(() => joinSafe(['shows', '..', 'x'])));
t('joinSafe refuses a dot file', throws(() => joinSafe(['.ssh'])));
t('joinSafe refuses a slash inside a part', throws(() => joinSafe(['a/b'])));
t('joinSafe refuses a space', throws(() => joinSafe(['a b'])));
t('joinSafe joins safe parts', joinSafe(['shows', 'My_show', 'a.mp4']) === 'shows/My_show/a.mp4');

const used = new Set<string>();
const a = uniquePath(used, ['clips'], 'Intro.mp4');
const b = uniquePath(used, ['clips'], 'intro.mp4');
const c = uniquePath(used, ['clips'], 'Intro.mp4');
t('two files never share a name (case ignored)', a === 'clips/Intro.mp4' && b === 'clips/intro-2.mp4' && c === 'clips/Intro-3.mp4');
t('extension kept from keys', extOf('uploads/x/y.WebM') === 'webm' && extOf('uploads/x/noext') === 'bin' && extOf(undefined, 'mp4') === 'mp4');

const sizes = (xs: number[]) => xs.map((sizeBytes) => ({ sizeBytes }));
t('files fill a part in order', JSON.stringify(planParts(sizes([4, 4, 4]), 10)) === JSON.stringify([1, 1, 2]));
t('a file bigger than a part becomes a link (0)', JSON.stringify(planParts(sizes([3, 50, 3]), 10)) === JSON.stringify([1, 0, 1]));
t('the reserve is kept free', JSON.stringify(planParts(sizes([4, 4]), 10, 3)) === JSON.stringify([1, 2]));
t('the entry cap starts a new part', JSON.stringify(planParts(sizes([1, 1, 1]), 100, 0, 2)) === JSON.stringify([1, 1, 2]));
t('parts stay under 4 GB by default', DEFAULT_PART_BYTES < 4 * 1024 ** 3);

t('anyone exports their own content', canExport('mine', 'viewer') && canExport('mine', null));
t('only the owner exports the workspace', canExport('workspace', 'owner') && !canExport('workspace', 'admin') && !canExport('workspace', 'editor') && !canExport('workspace', 'viewer'));
t('scope values', isExportScope('mine') && isExportScope('workspace') && !isExportScope('all'));
t('links expire after 7 days', KEEP_DAYS === 7 && expiresAt(new Date(0)).getTime() === 7 * 86_400_000);
t('part names', partName(new Date('2026-12-06T00:00:00Z'), 1, 1) === 'cue-content-2026-12-06.zip' && partName(new Date('2026-12-06T00:00:00Z'), 2, 3) === 'cue-content-2026-12-06-part-2-of-3.zip');

t('writer refuses ../ names', throws(() => checkEntryName('a/../b')) && throws(() => checkEntryName('../x')) && throws(() => checkEntryName('/x')) && throws(() => checkEntryName('a\\b')) && throws(() => checkEntryName('é')));

async function zipRoundTrip(): Promise<void> {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'cue-zip-check-'));
  try {
    const big = Buffer.alloc(3 * 1024 * 1024 + 17, 7);
    big.write('hello', 1000);
    writeFileSync(path.join(dir, 'src.bin'), big);
    const zip = await ZipFileWriter.create(path.join(dir, 'out.zip'), new Date('2026-12-06T12:00:00Z'));
    await zip.addBuffer('manifest.json', Buffer.from('{"ok":true}'));
    await zip.addFile('shows/My_show/tracks/cam.bin', path.join(dir, 'src.bin'));
    await zip.addBuffer('empty.txt', Buffer.alloc(0));
    let dupRefused = false;
    try { await zip.addBuffer('Manifest.json', Buffer.from('x')); } catch { dupRefused = true; }
    t('writer refuses a second file of the same name (case ignored)', dupRefused);
    await zip.close();
    const read = readPackZip(readFileSync(path.join(dir, 'out.zip')), { maxFiles: 10, maxFileBytes: 10 * 1024 * 1024, maxTotalBytes: 20 * 1024 * 1024, maxRatio: 100 });
    t('the strict reader opens the zip', read.ok);
    if (read.ok) {
      const by = new Map(read.files.map((f) => [f.path, f.data]));
      t('names as written', [...by.keys()].sort().join(',') === 'empty.txt,manifest.json,shows/My_show/tracks/cam.bin');
      t('large file content matches (CRC checked by the reader)', Buffer.compare(by.get('shows/My_show/tracks/cam.bin') ?? Buffer.alloc(0), big) === 0);
      t('small file content matches', by.get('manifest.json')?.toString() === '{"ok":true}' && by.get('empty.txt')?.length === 0);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

void zipRoundTrip().then(() => {
  if (failed) { process.stdout.write(`\n${failed} failed\n`); process.exit(1); }
  process.stdout.write('\nall content export rule checks passed\n');
});
