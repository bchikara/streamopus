// Looks (../../../utils/looks.ts, twin of frontend/lib/edit/looks.ts) and how the export draws them (../lookFilter.ts,
// ../pictureFilter.ts colorFilters).
//
//   run (from backend/):  npx tsx src/services/export/__checks__/export-looks.check.ts
//
// Asserts: .cube files are read (3D and 1D, sizes 2..65, comments, TITLE, DOMAIN_MIN/MAX, Resolve's INPUT_RANGE,
// CRLF) and bad ones refused with a reason; both twins give the same LUTs and the same tetrahedral values;
// intensity mixing equals mixing the LUT with an identity LUT; stored levels round-trip; the schema keeps a
// look on a camera only and an untouched edit keeps its docHash; a log LUT is recognised. With ffmpeg, on a
// colour chart (the 24 ColorChecker patches and a grey ramp): every built-in and an imported 17-point LUT, at
// full and 60% intensity, after colour settings, drawn by the export's own filters against the shared maths
// (mean and worst dE76), and against the preview's maths (8-bit colour tables, float matrix and look, as
// components/tape/edit/background/compositor.ts draws it).

import { spawnSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { docHashOf } from '../../../utils/docHash';
import { sanitizeEditDoc } from '../../../utils/editSchema';
import * as L from '../../../utils/looks';
import { applyColor, colorTables, saturationMatrix, type Picture } from '../../../utils/picture';
import { colorFilters } from '../pictureFilter';
import { cubeText, resolveLooks } from '../lookFilter';

type Twin = typeof L;
const FRONTEND = '../../../../../frontend/lib/edit/looks';

let pass = 0;
let fail = 0;
function check(cond: boolean, name: string, detail?: unknown): void {
  if (cond) pass++;
  else { fail++; process.stdout.write(`  FAIL ${name}${detail !== undefined ? ` — ${JSON.stringify(detail)}` : ''}\n`); }
}
const say = (s: string) => process.stdout.write(`  ${s}\n`);
const P1 = 'aaaaaaaaaaaaaaaaaaaaaaaa';
type RGB = [number, number, number];

/** A test look: teal shadows, orange highlights, more contrast (what "cinematic" LUT packs sell). */
const tealOrange = (c: RGB): RGB => {
  const y = 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
  const k = y < 0.5 ? 0.5 * Math.pow(2 * y, 1.3) : 1 - 0.5 * Math.pow(2 - 2 * y, 1.3);
  return [c[0] + (k - y) + 0.06 * (y - 0.45), c[1] + (k - y) + 0.01, c[2] + (k - y) - 0.07 * (y - 0.45)];
};
function cubeOf(lut: L.Lut, head: string, sep = '\n'): string {
  const rows: string[] = [];
  for (let i = 0; i < lut.data.length; i += 3) rows.push(`${lut.data[i].toFixed(6)} ${lut.data[i + 1].toFixed(6)} ${lut.data[i + 2].toFixed(6)}`);
  return `${head}${sep}${rows.join(sep)}${sep}`;
}

function parsing(): L.Lut {
  const src = L.lutFrom(17, tealOrange);
  const text = cubeOf(src, '# made by a check\nTITLE "Teal Orange"\n\nLUT_3D_SIZE 17\nDOMAIN_MIN 0 0 0\nDOMAIN_MAX 1 1 1');
  const r = L.parseCube(text);
  check(r.ok && r.lut.size === 17 && r.title === 'Teal Orange' && r.kind === '3d', '3D cube read with comments, TITLE, DOMAIN', r.ok ? r.title : r.message);
  const crlf = L.parseCube(cubeOf(src, 'LUT_3D_SIZE 17', '\r\n'));
  check(crlf.ok, 'CRLF line ends');
  let worst = 0;
  if (r.ok) for (let i = 0; i < src.data.length; i++) worst = Math.max(worst, Math.abs(r.lut.data[i] - Math.min(1, Math.max(0, src.data[i]))));
  check(worst < 1e-6, 'values as written', worst);
  for (const n of [2, 33, 65]) check(L.parseCube(cubeOf(L.lutFrom(n, (c) => c), `LUT_3D_SIZE ${n}`)).ok, `size ${n} accepted`);
  const ramp = Array.from({ length: 1024 }, (_, i) => { const v = Math.pow(i / 1023, 0.8); return `${v} ${v} ${v}`; }).join('\n');
  const one = L.parseCube(`LUT_1D_SIZE 1024\n${ramp}\n`);
  const at = one.ok ? L.lutAt(one.lut, [0.3, 0.3, 0.3])[0] : -1;
  check(one.ok && one.kind === '1d' && one.lut.size === L.LOOK_SIZE && Math.abs(at - Math.pow(0.3, 0.8)) < 0.003, '1D table read into a 33-point cube', at);
  // A domain of 0..2: the picture's 0..1 is the lower half of the file's cube.
  // Each node holds its place in the cube (0..1), so an input x in 0..2 comes out as x / 2.
  const wide = L.parseCube(cubeOf(L.lutFrom(9, (c) => c), 'LUT_3D_SIZE 9\nDOMAIN_MIN 0 0 0\nDOMAIN_MAX 2 2 2'));
  const w = wide.ok ? L.lutAt(wide.lut, [0.8, 0.4, 0.2]) : [9, 9, 9];
  check(wide.ok && Math.abs(w[0] - 0.4) < 1e-3 && Math.abs(w[2] - 0.1) < 1e-3, 'DOMAIN_MAX 2: resampled onto 0..1', w);
  const resolve = L.parseCube(cubeOf(L.lutFrom(5, (c) => c), 'LUT_3D_SIZE 5\nLUT_3D_INPUT_RANGE 0.0 1.0'));
  check(resolve.ok, "Resolve's LUT_3D_INPUT_RANGE");
  const bad: Array<[string, string]> = [
    ['LUT_3D_SIZE 17\n0 0 0\n', 'too few lines'],
    [cubeOf(L.lutFrom(2, (c) => c), 'LUT_3D_SIZE 1'), 'size 1'],
    [cubeOf(L.lutFrom(2, (c) => c), 'LUT_3D_SIZE 66'), 'size 66'],
    ['hello world\n', 'not a cube'],
    ['0 0 0\n1 1 1\n', 'no size'],
    [`LUT_1D_SIZE 2\nLUT_3D_SIZE 2\n${'0 0 0\n'.repeat(8)}`, 'shaper and cube'],
    [`LUT_3D_SIZE 2\n${'0 0 x\n'.repeat(8)}`, 'not numbers'],
    [`LUT_3D_SIZE 2\n${'0 0\n'.repeat(8)}`, 'two numbers'],
    [`LUT_3D_SIZE 2\n0 0 0\nTITLE "late"\n${'0 0 0\n'.repeat(7)}`, 'setting after data'],
    [`LUT_3D_SIZE 2\nDOMAIN_MIN 1 1 1\nDOMAIN_MAX 0 0 0\n${'0 0 0\n'.repeat(8)}`, 'domain upside down'],
    ['\0\x01\x02binary', 'binary'],
  ];
  for (const [t, name] of bad) { const b = L.parseCube(t); check(!b.ok && b.message.length > 0, `refused: ${name}`, b.ok ? 'accepted' : b.message); }
  check(L.looksLogInput(L.lutFrom(33, (c) => c.map((v) => Math.min(1, Math.max(0, (v - 0.37) * 2.6 + 0.4))) as RGB), 'My grade'), 'a log-to-709 curve is recognised by its shape');
  check(L.looksLogInput(L.lutFrom(2, (c) => c), 'Arri LogC to Rec709'), 'and by its name');
  check(L.BUILTIN_LOOKS.every((b) => !L.looksLogInput(L.builtinLut(b.id), b.name)), 'no built-in reads as a log LUT');
  return r.ok ? r.lut : src;
}

async function twins(imported: L.Lut): Promise<void> {
  const front = (await import(FRONTEND)) as Twin;
  let worst = 0;
  for (const b of L.BUILTIN_LOOKS) {
    const a = L.builtinLut(b.id);
    const f = front.builtinLut(b.id);
    for (let i = 0; i < a.data.length; i++) worst = Math.max(worst, Math.abs(a.data[i] - f.data[i]));
  }
  check(worst === 0, 'built-in LUTs equal in both copies', worst);
  let interp = 0;
  for (const lut of [imported, L.builtinLut('film'), L.builtinLut('punchy')]) {
    for (let i = 0; i < 2000; i++) {
      const c: RGB = [((i * 37) % 101) / 100, ((i * 53) % 97) / 96, ((i * 71) % 89) / 88];
      const a = L.applyLook(lut, 0.7, c);
      const b = front.applyLook(lut, 0.7, c);
      interp = Math.max(interp, ...a.map((v, k) => Math.abs(v - b[k])));
      const mixed = L.lutAt(L.mixLut(lut, 0.7), c);
      worst = Math.max(worst, ...mixed.map((v, k) => Math.abs(v - a[k])));
    }
  }
  check(interp === 0, 'tetrahedral look equal in both copies', interp);
  check(worst < 1e-5, 'intensity: mixing the LUT with identity = mixing the picture', worst);
  const id = L.lutFrom(17, (c) => c);
  check([0.123, 0.5, 0.987].every((v) => Math.abs(L.lutAt(id, [v, 0.3, 0.8])[0] - v) < 1e-6), 'an identity LUT changes nothing');
  const back = L.lutFromLevels(imported.size, L.lutToLevels(imported));
  let q = 0;
  if (back) for (let i = 0; i < imported.data.length; i++) q = Math.max(q, Math.abs(back.data[i] - imported.data[i]));
  check(back !== null && q <= 0.5 / 65535 + 1e-7, 'stored 16-bit levels round-trip', q);
}

function schema(): void {
  const doc = (people: Record<string, unknown>) => { const r = sanitizeEditDoc({ clips: [{ id: 'c1', start: 0, end: 10 }], layouts: [{ id: 'l1', at: 0, kind: 'grid' }], people }, 10); if (!r.ok) throw new Error(r.message); return r.doc; };
  check(docHashOf(doc({ [P1]: { camera: { look: { id: 'nope' } } } })) === docHashOf(doc({ [P1]: {} })), 'unknown look dropped, docHash as without');
  const d = doc({ [P1]: { camera: { look: { id: 'WARM', amount: 7 } }, screen: { look: { id: 'cool' } }, bySource: { ['b'.repeat(24)]: { camera: { look: { id: `lut:${'C'.repeat(24)}`, amount: 0.4567 } } } } } });
  check(JSON.stringify(d.people[P1].camera) === '{"look":{"id":"warm"}}', 'id lowercased, amount held to 1 and left out', d.people[P1].camera);
  check(!d.people[P1].screen, 'a screen keeps no look', d.people[P1].screen);
  check(JSON.stringify(d.people[P1].bySource) === JSON.stringify({ ['b'.repeat(24)]: { camera: { look: { id: `lut:${'c'.repeat(24)}`, amount: 0.457 } } } }), 'per-source imported look kept, amount rounded', d.people[P1].bySource);
}

/* ---------------------------------------------------------------- ffmpeg */

/** ColorChecker 24 (sRGB, 8-bit, BabelColor averages) and an 8-step grey ramp. */
const CHART: RGB[] = [
  [115, 82, 68], [194, 150, 130], [98, 122, 157], [87, 108, 67], [133, 128, 177], [103, 189, 170],
  [214, 126, 44], [80, 91, 166], [193, 90, 99], [94, 60, 108], [157, 188, 64], [224, 163, 46],
  [56, 61, 150], [70, 148, 73], [175, 54, 60], [231, 199, 31], [187, 86, 149], [8, 133, 161],
  [243, 243, 242], [200, 200, 200], [160, 160, 160], [122, 122, 121], [85, 85, 85], [52, 52, 52],
  [0, 0, 0], [32, 32, 32], [64, 64, 64], [96, 96, 96], [128, 128, 128], [192, 192, 192], [224, 224, 224], [255, 255, 255],
];
const lin = (c: number) => { const v = c / 255; return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
function deltaE(a: readonly number[], b: readonly number[]): number {
  const lab = (rgb: readonly number[]) => {
    const [r, g, bl] = rgb.map(lin);
    const f = (t: number) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
    const X = f((0.4124 * r + 0.3576 * g + 0.1805 * bl) / 0.95047); const Y = f(0.2126 * r + 0.7152 * g + 0.0722 * bl); const Z = f((0.0193 * r + 0.1192 * g + 0.9505 * bl) / 1.08883);
    return [116 * Y - 16, 500 * (X - Y), 200 * (Y - Z)];
  };
  const p = lab(a); const q = lab(b);
  return Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
}

function run(filter: string, input: Buffer, w: number, h: number): Buffer {
  const r = spawnSync('ffmpeg', ['-v', 'error', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-s', `${w}x${h}`, '-i', 'pipe:0', '-vf', filter, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', 'pipe:1'], { input, maxBuffer: 1 << 24 });
  if (r.status !== 0) throw new Error(String(r.stderr));
  return r.stdout;
}

/** The preview's maths (compositor.ts): curves read from 8-bit tables, the matrix and the look in float. */
function previewOf(p: Picture, lut: L.Lut | null, amount: number, c: RGB): RGB {
  const t = colorTables(p, 256);
  const m = saturationMatrix(p.saturation ?? 0);
  const v = [0, 1, 2].map((k) => Math.round(t[k][Math.round(c[k] * 255)] * 255) / 255);
  const s = [0, 1, 2].map((r) => Math.min(1, Math.max(0, m[r * 3] * v[0] + m[r * 3 + 1] * v[1] + m[r * 3 + 2] * v[2]))) as RGB;
  return lut ? L.applyLook(lut, amount, s) : s;
}

interface Stat { mean: number; worst: number; levels: number; preview: number; skin: number }
async function measure(dir: string, id: string, amount: number, colour: Picture, lut: L.Lut): Promise<Stat> {
  const look = { id, ...(amount !== 1 ? { amount } : {}) };
  const picture: Picture = { ...colour, look };
  const d = await resolveLooks({ people: { [P1]: { camera: picture } } } as unknown as Parameters<typeof resolveLooks>[0], 'nobody', dir);
  const resolved = d.people[P1].camera as Picture;
  const filters = colorFilters(resolved).slice(1, -1).join(',');
  const input = Buffer.from(CHART.flat());
  const out = run(`format=rgb24,${filters}`, input, CHART.length, 1);
  let sum = 0; let worst = 0; let levels = 0; let preview = 0; let skin = 0;
  CHART.forEach((c, i) => {
    const raw = c.map((v) => v / 255) as RGB;
    const want = L.applyLook(lut, amount, applyColor(colour, raw)).map((v) => v * 255);
    const got = [out[i * 3], out[i * 3 + 1], out[i * 3 + 2]];
    const e = deltaE(got, want);
    sum += e; worst = Math.max(worst, e);
    levels = Math.max(levels, ...got.map((v, k) => Math.abs(v - want[k])));
    preview += deltaE(got, previewOf(colour, lut, amount, raw).map((v) => v * 255));
    if (i < 2) skin = Math.max(skin, deltaE(c, L.applyLook(lut, amount, raw).map((v) => v * 255)));
  });
  return { mean: sum / CHART.length, worst, levels, preview: preview / CHART.length, skin };
}

async function onFfmpeg(imported: L.Lut): Promise<void> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'looks-check-'));
  try {
    // An imported LUT goes through the same file writing as a built-in (lutOfLook reads it from the database).
    fs.writeFileSync(path.join(dir, 'imported.cube'), cubeText(imported));
    const colours: Picture[] = [{}, { exposure: 0.4, contrast: 0.2, saturation: 0.3, temperature: -0.3 }];
    const cases: Array<{ id: string; lut: L.Lut }> = [...L.BUILTIN_LOOKS.map((b) => ({ id: b.id, lut: L.builtinLut(b.id) }))];
    for (const c of cases) for (const amount of [1, 0.6]) for (const colour of colours) {
      const s = await measure(dir, c.id, amount, colour, c.lut);
      check(s.mean < 1 && s.worst < 2, `export = maths: ${c.id} ${amount * 100}%${colour.exposure ? ' after colour' : ''}`, s);
      check(s.preview < 2, `export = preview maths: ${c.id} ${amount * 100}%${colour.exposure ? ' after colour' : ''}`, s);
      if (!colour.exposure) say(`${c.id.padEnd(7)} ${String(amount * 100).padStart(3)}%: export vs maths mean dE76 ${s.mean.toFixed(3)} (worst ${s.worst.toFixed(2)}, ${s.levels.toFixed(2)} levels); vs preview mean ${s.preview.toFixed(3)}; skin patches moved dE ${s.skin.toFixed(1)}`);
    }
    // The imported LUT by hand: written mixed like resolveLooks does, then lut3d.
    for (const amount of [1, 0.6]) {
      const file = path.join(dir, `imp_${amount}.cube`);
      fs.writeFileSync(file, cubeText(L.mixLut(imported, amount), 0.5 / 255));
      const out = run(`format=rgb24,lut3d=file='${file}':interp=tetrahedral`, Buffer.from(CHART.flat()), CHART.length, 1);
      let sum = 0; let worst = 0;
      CHART.forEach((c, i) => { const want = L.applyLook(imported, amount, c.map((v) => v / 255) as RGB).map((v) => v * 255); const e = deltaE([out[i * 3], out[i * 3 + 1], out[i * 3 + 2]], want); sum += e; worst = Math.max(worst, e); });
      check(sum / CHART.length < 1 && worst < 2, `export = maths: imported 17-point ${amount * 100}%`, { mean: sum / CHART.length, worst });
      say(`imported ${String(amount * 100).padStart(3)}%: export vs maths mean dE76 ${(sum / CHART.length).toFixed(3)} (worst ${worst.toFixed(2)})`);
    }
    check(colorFilters({ look: { id: 'warm' } }).length === 0, 'a look not written yet adds no filter (and an untouched picture none at all)');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

async function main(): Promise<void> {
  const imported = parsing();
  await twins(imported);
  schema();
  await onFfmpeg(imported);
  process.stdout.write(`${pass} passed, ${fail} failed\n`);
  process.exit(fail ? 1 : 0);
}
void main();
