// Standalone check for the repurpose "Download pack" (tracker ux-bulk-quick-wins): no database, no network.
//
//   run (from backend/):  npx tsx src/services/repurpose/__checks__/repurpose-pack.check.ts
//
// Asserts: the pack's file names (drafts in a fixed order, empty ones left
// out, quote cards under quote-cards/ named from their words, unsafe
// characters dropped, repeats made unique); the stored ZIP is byte-exact
// (headers, CRC, sizes, central directory) and, when the system has
// `unzip`, it lists and tests clean and gives back every file unchanged.

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { crc32 } from 'node:zlib';
import { packEntries, safeName } from '../packEntries';
import { uniqueNames, zipStore } from '../../../utils/zipStore';

let passed = 0;
function check(name: string, fn: () => void): void {
  fn();
  passed++;
  process.stdout.write(`  ok  ${name}\n`);
}

const png = (n: number) => Buffer.from(Array.from({ length: 64 }, (_, i) => (i * 7 + n) % 256));

check('drafts in a fixed order, empty ones and unknown kinds left out', () => {
  const e = packEntries([
    { kind: 'newsletter', body: 'Hello subscribers' }, { kind: 'blog', body: '# Post' }, { kind: 'linkedin', body: '   ' },
    { kind: 'show-notes', body: 'Notes' }, { kind: 'mystery', body: 'x' },
  ], []);
  assert.deepEqual(e.map((x) => x.name), ['show-notes.md', 'blog-post.md', 'newsletter.md']);
  assert.equal(e[1].data.toString('utf8'), '# Post\n');
});

check('quote cards named from their first words and size', () => {
  const e = packEntries([], [
    { text: 'The key is that 80% of revenue came from 3 customers', width: 1080, height: 1080, png: png(1) },
    { text: '../../etc/passwd "quoted" <b>', width: 1200, height: 675, png: png(2) },
    { text: '!!!', width: 1080, height: 1920, png: png(3) },
  ]);
  assert.deepEqual(e.map((x) => x.name), [
    'quote-cards/The key is that 80 of 1080x1080.png',
    'quote-cards/etc passwd quoted b 1200x675.png',
    'quote-cards/quote 3 1080x1920.png',
  ]);
  for (const x of e) assert.ok(!x.name.slice('quote-cards/'.length).includes('/') && !x.name.includes('..'));
});

check('safe names keep letters in any script', () => {
  assert.equal(safeName('Café   déjà vu: ¿qué?', 'x'), 'Café déjà vu qué');
  assert.equal(safeName('שלום עולם', 'x'), 'שלום עולם');
  assert.equal(safeName('***', 'fallback'), 'fallback');
});

check('repeated names are made unique before the extension', () => {
  assert.deepEqual(uniqueNames(['a.png', 'A.png', 'a.png', 'b']), ['a.png', 'A (2).png', 'a (3).png', 'b']);
});

check('the stored archive is byte-exact', () => {
  const files = [{ name: 'blog-post.md', data: Buffer.from('# Hi\n') }, { name: 'quote-cards/é 1x1.png', data: png(9) }];
  const zip = zipStore(files, new Date(2026, 11, 20, 10, 30, 14));
  assert.equal(zip.readUInt32LE(0), 0x04034b50);
  assert.equal(zip.readUInt16LE(6) & 0x0800, 0x0800, 'UTF-8 names');
  assert.equal(zip.readUInt32LE(14), crc32(files[0].data) >>> 0);
  assert.equal(zip.readUInt32LE(18), files[0].data.length);
  const end = zip.length - 22;
  assert.equal(zip.readUInt32LE(end), 0x06054b50);
  assert.equal(zip.readUInt16LE(end + 10), 2);
  const cdSize = zip.readUInt32LE(end + 12);
  const cdOffset = zip.readUInt32LE(end + 16);
  assert.equal(cdOffset + cdSize, end);
  assert.equal(zip.readUInt32LE(cdOffset), 0x02014b50);
  const time = zip.readUInt16LE(10);
  assert.equal(time >> 11, 10);
  assert.equal((time >> 5) & 63, 30);
  assert.equal((time & 31) * 2, 14);
});

check('unzip lists, tests and returns every file unchanged', () => {
  const probe = spawnSync('unzip', ['-v'], { encoding: 'utf8' });
  if (probe.status !== 0) { process.stdout.write('      (no unzip on this machine: skipped)\n'); return; }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cue-pack-check-'));
  try {
    const entries = packEntries([{ kind: 'blog', body: 'Blog body' }, { kind: 'newsletter', body: 'Subject: Hi' }],
      [{ text: 'One line', width: 1080, height: 1080, png: png(4) }, { text: 'One line', width: 1080, height: 1080, png: png(5) }]);
    const file = path.join(dir, 'pack.zip');
    fs.writeFileSync(file, zipStore(entries));
    const t = spawnSync('unzip', ['-t', file], { encoding: 'utf8' });
    assert.equal(t.status, 0, t.stdout + t.stderr);
    const out = path.join(dir, 'out');
    const x = spawnSync('unzip', ['-q', file, '-d', out], { encoding: 'utf8' });
    assert.equal(x.status, 0, x.stderr);
    assert.equal(fs.readFileSync(path.join(out, 'blog-post.md'), 'utf8'), 'Blog body\n');
    assert.deepEqual(fs.readFileSync(path.join(out, 'quote-cards', 'One line 1080x1080.png')), png(4));
    assert.deepEqual(fs.readFileSync(path.join(out, 'quote-cards', 'One line 1080x1080 (2).png')), png(5));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

process.stdout.write(`repurpose pack: ${passed} passed\n`);
