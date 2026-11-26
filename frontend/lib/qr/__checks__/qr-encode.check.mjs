// Run: node --experimental-strip-types lib/qr/__checks__/qr-encode.check.mjs
// The QR encoder for "From your phone" (lib/qr/qrEncode.ts, qrMatrix.ts), against published vectors:
// Reed-Solomon codewords for "HELLO WORLD" 1-M (Thonky's QR tutorial), format strings (L/mask 4, M/mask 0 ...),
// version 7 information, sizes and alignment positions from the standard's table, byte-mode capacities.
// Then every code is read back by this check's own decoder (format bits, unmask, zig-zag, de-interleave,
// Reed-Solomon remainders, byte mode) and, when Python with OpenCV is installed, drawn to an image and decoded
// by OpenCV's QR reader (skipped with a note when it is not).
import { registerHooks } from 'node:module';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
registerHooks({ resolve(spec, ctx, next) { try { return next(spec, ctx); } catch (e) { if (spec.startsWith('.') && !spec.endsWith('.ts')) return next(`${spec}.ts`, ctx); throw e; } } });
const E = await import('../qrEncode.ts');
const M = await import('../qrMatrix.ts');

let fail = 0;
let n = 0;
const t = (name, ok, extra = '') => { n++; if (!ok) fail++; if (!ok) console.log('FAIL ' + name + (extra !== '' ? '  ' + JSON.stringify(extra) : '')); };

// Reed-Solomon (Thonky: "HELLO WORLD", version 1-M, alphanumeric data codewords and their 10 EC codewords).
const hello = [32, 91, 11, 120, 209, 114, 220, 77, 67, 64, 236, 17, 236, 17, 236, 17];
t('RS: HELLO WORLD 1-M', E.rsRemainder(hello, E.rsDivisor(10)).join() === '196,35,39,119,235,215,231,226,93,23', E.rsRemainder(hello, E.rsDivisor(10)));
t('GF: 2*128 wraps', E.gfMul(2, 128) === 29);
t('GF: x*1', E.gfMul(87, 1) === 87);

// Format information (ISO 18004 Annex C table / Thonky).
const fmt = (ecc, mask) => E.formatBits(ecc, mask).toString(2).padStart(15, '0');
t('format L mask 4', fmt('L', 4) === '110011000101111', fmt('L', 4));
t('format M mask 0', fmt('M', 0) === '101010000010010', fmt('M', 0));
t('format Q mask 7', fmt('Q', 7) === '010101111101101', fmt('Q', 7));
t('format H mask 0', fmt('H', 0) === '001011010001001');
t('format H mask 2', fmt('H', 2) === '001110011100111', fmt('H', 2));
t('version 7 info', E.versionBits(7).toString(2).padStart(18, '0') === '000111110010010100');
t('version 40 info', E.versionBits(40).toString(2).padStart(18, '0') === '101000110001101001');

// Alignment centres (standard table, Annex E) and capacities.
t('align v1 none', E.alignmentPositions(1).length === 0);
t('align v2', E.alignmentPositions(2).join() === '6,18');
t('align v7', E.alignmentPositions(7).join() === '6,22,38');
t('align v32', E.alignmentPositions(32).join() === '6,34,60,86,112,138');
t('align v40', E.alignmentPositions(40).join() === '6,30,58,86,114,142,170');
// Byte capacities (Thonky table): 1-L 17, 1-M 14, 1-H 7, 10-M 213, 40-L 2953.
const cap = (v, e) => Math.floor((E.dataCodewords(v, e) * 8 - 4 - (v <= 9 ? 8 : 16)) / 8);
t('capacity 1-L 17', cap(1, 'L') === 17);
t('capacity 1-M 14', cap(1, 'M') === 14);
t('capacity 1-H 7', cap(1, 'H') === 7);
t('capacity 10-M 213', cap(10, 'M') === 213);
t('capacity 40-L 2953', cap(40, 'L') === 2953);
t('version for 14 bytes M is 1, 15 is 2', M.versionFor(14, 'M') === 1 && M.versionFor(15, 'M') === 2);

/** This check's own reader: back from modules to text. */
function decode(code) {
  const { size, modules } = code;
  const version = (size - 17) / 4;
  let read = 0;
  for (let i = 0; i <= 5; i++) read |= (modules[i][8] ? 1 : 0) << i;
  read |= (modules[7][8] ? 1 : 0) << 6; read |= (modules[8][8] ? 1 : 0) << 7; read |= (modules[8][7] ? 1 : 0) << 8;
  for (let i = 9; i < 15; i++) read |= (modules[8][14 - i] ? 1 : 0) << i;
  let found = null;
  for (const ecc of ['L', 'M', 'Q', 'H']) for (let mask = 0; mask < 8; mask++) if (E.formatBits(ecc, mask) === read) found = { ecc, mask };
  if (!found) return { error: 'format' };
  const fn = M.functionMap(version, found.ecc);
  const order = M.dataOrder(size, (x, y) => fn[y][x]);
  const raw = Math.floor(E.rawDataModules(version) / 8);
  const bytes = new Array(raw).fill(0);
  order.slice(0, raw * 8).forEach(([x, y], i) => { const v = modules[y][x] !== E.MASKS[found.mask](x, y); if (v) bytes[i >>> 3] |= 1 << (7 - (i & 7)); });
  // De-interleave and check each block's Reed-Solomon remainder.
  const { blocks, eccLen } = E.blockLayout(version, found.ecc);
  const shortLen = Math.floor(raw / blocks);
  const shortBlocks = blocks - (raw % blocks);
  const grid = Array.from({ length: blocks }, () => []);
  let k = 0;
  for (let i = 0; i < shortLen + 1; i++) for (let j = 0; j < blocks; j++) {
    if (i === shortLen - eccLen && j < shortBlocks) continue;
    grid[j].push(bytes[k++]);
  }
  const data = [];
  for (const b of grid) {
    const d = b.slice(0, b.length - eccLen);
    if (E.rsRemainder(d, E.rsDivisor(eccLen)).join() !== b.slice(b.length - eccLen).join()) return { error: 'rs' };
    data.push(...d);
  }
  const bits = data.flatMap((b) => [7, 6, 5, 4, 3, 2, 1, 0].map((i) => (b >> i) & 1));
  const take = (from, len) => bits.slice(from, from + len).reduce((a, b) => (a << 1) | b, 0);
  if (take(0, 4) !== 4) return { error: 'mode' };
  const lenBits = version <= 9 ? 8 : 16;
  const len = take(4, lenBits);
  const out = Array.from({ length: len }, (_, i) => take(4 + lenBits + i * 8, 8));
  return { text: new TextDecoder().decode(Uint8Array.from(out)), ...found, version };
}
const samples = [
  ['https://cue.example.com/u/AbCdEfGhIjKlMnOpQrStUv', 'M'],
  ['HELLO WORLD', 'Q'],
  ['a', 'H'],
  ['https://app.cue.example/u/x?y=1&z=' + 'q'.repeat(120), 'M'],
  ['Unicode check: Zoe and Jose' + 'éè', 'L'],
  ['x'.repeat(400), 'M'],
];
const codes = samples.map(([text, ecc]) => ({ text, ecc, code: M.encodeQr(text, ecc) }));
for (const { text, ecc, code } of codes) {
  t(`size matches version (${text.slice(0, 20)})`, code.size === code.version * 4 + 17 && code.modules.length === code.size);
  const d = decode(code);
  t(`own decoder reads ${ecc} v${code.version} mask ${code.mask}: ${text.slice(0, 24)}`, d.text === text && d.ecc === ecc && d.mask === code.mask, d);
  t(`finder corner dark (${text.slice(0, 12)})`, code.modules[0][0] && code.modules[0][code.size - 1] && code.modules[code.size - 1][0]);
  t(`dark module (${text.slice(0, 12)})`, code.modules[code.size - 8][8] === true);
}
t('versions covered include 7+ (version info)', codes.some((c) => c.code.version >= 7));
for (let mask = 0; mask < 8; mask++) { const c = M.encodeQr('mask test', 'M', mask); t(`forced mask ${mask} decodes`, decode(c).text === 'mask test' && c.mask === mask); }
t('svg path has a square per dark module', (M.qrPath(codes[1].code).match(/M/g) ?? []).length === codes[1].code.modules.flat().filter(Boolean).length);

// OpenCV, when installed: draw each code (4 px a module, 4-module quiet zone) to a PGM and decode it.
const py = spawnSync('python3', ['-c', 'import cv2; print(cv2.__version__)'], { encoding: 'utf8' });
if (py.status !== 0) {
  console.log('skip OpenCV decode (python3 with cv2 not installed)');
} else {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qr-check-'));
  const files = codes.slice(0, 5).map(({ code }, i) => {
    const scale = 6;
    const q = 4;
    const w = (code.size + 2 * q) * scale;
    const px = Buffer.alloc(w * w, 255);
    code.modules.forEach((row, y) => row.forEach((dark, x) => {
      if (!dark) return;
      for (let dy = 0; dy < scale; dy++) for (let dx = 0; dx < scale; dx++) px[((y + q) * scale + dy) * w + (x + q) * scale + dx] = 0;
    }));
    const file = path.join(dir, `q${i}.pgm`);
    fs.writeFileSync(file, Buffer.concat([Buffer.from(`P5\n${w} ${w}\n255\n`), px]));
    return file;
  });
  const script = 'import cv2,sys,json\nd=cv2.QRCodeDetector()\nprint(json.dumps([d.detectAndDecode(cv2.imread(f,0))[0] for f in sys.argv[1:]]))';
  const r = spawnSync('python3', ['-I', '-c', script, ...files], { encoding: 'utf8' });
  const got = r.status === 0 ? JSON.parse(r.stdout.trim().split('\n').pop()) : [];
  codes.slice(0, 5).forEach(({ text }, i) => t(`OpenCV decodes ${text.slice(0, 30)}`, got[i] === text, { got: got[i], err: r.stderr.slice(-300) }));
  fs.rmSync(dir, { recursive: true, force: true });
  console.log(`OpenCV ${py.stdout.trim()} decoded ${got.filter((g, i) => g === codes[i].text).length} of 5`);
}

console.log(`${n - fail} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
