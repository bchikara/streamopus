// The grade and the effects (../../../utils/grade.ts, twin of frontend/lib/edit/grade.ts) and how the export draws
// them (../gradeFilter.ts, ../pictureFilter.ts).
//
//   run (from backend/):  npx tsx src/services/export/__checks__/export-grade.check.ts
//
// Asserts: both twins give the same numbers; the schema drops neutral grades and effects (an untouched edit keeps its
// docHash) and clamps bad values; an edit with none of the new settings draws exactly the graph it drew before (a
// fixed hash of every ffmpeg argument for a mixed edit); with ffmpeg on generated frames: curves + wheels equal the
// preview's tables level for level, the HSL secondary's lut3d equals the preview's tetrahedral read of the same LUT,
// and blur, sharpen, glow and vignette stay within a few levels of the preview's reference maths (true Gaussian).
// The measured differences are printed.

import { spawnSync } from 'child_process';
import { createHash } from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { docHashOf } from '../../../utils/docHash';
import { sanitizeEditDoc } from '../../../utils/editSchema';
import * as G from '../../../utils/grade';
import { lutAt } from '../../../utils/looks';
import type { Picture } from '../../../utils/picture';
import { colorFilters } from '../pictureFilter';
import { effectStatements, resolveGrade } from '../gradeFilter';
import { planTimeline } from '../planTimeline';
import { chunkArgs, planChunks } from '../planChunks';

type Twin = typeof G;
type RGB = [number, number, number];
const FRONTEND = '../../../../../frontend/lib/edit/grade';
const P1 = 'aaaaaaaaaaaaaaaaaaaaaaaa';
const P2 = 'bbbbbbbbbbbbbbbbbbbbbbbb';

let pass = 0;
let fail = 0;
function check(cond: boolean, name: string, detail?: unknown): void {
  if (cond) pass++;
  else { fail++; process.stdout.write(`  FAIL ${name}${detail !== undefined ? ` — ${JSON.stringify(detail)}` : ''}\n`); }
}
const say = (s: string) => process.stdout.write(`  ${s}\n`);

const GRADE: G.Grade = {
  lift: { h: 200, a: 0.4, l: -0.2 }, gamma: { h: 30, a: 0.3, l: 0.25 }, gain: { h: 40, a: 0.2, l: 0.1 },
  curves: { m: [[0, 0.04], [0.25, 0.2], [0.75, 0.82], [1, 0.97]], r: [[0, 0], [0.5, 0.56], [1, 1]], b: [[0, 0.05], [0.6, 0.55], [1, 0.95]] },
};
const SECONDARY: G.Secondary = { hue: 25, width: 50, soft: 25, dh: -15, ds: 0.35, dl: 0.1 };
const FX: G.PictureEffects = { blur: 0.3, sharpen: 0.6, glow: 0.5, vignette: 0.6 };

async function twins(): Promise<void> {
  const F = (await import(FRONTEND)) as Twin;
  const a = G.gradeTables(GRADE);
  const b = F.gradeTables(GRADE);
  check(JSON.stringify(a) === JSON.stringify(b), 'curves and wheels tables equal in both copies');
  let worst = 0;
  for (let i = 0; i < 3000; i++) {
    const c: RGB = [((i * 37) % 101) / 100, ((i * 53) % 97) / 96, ((i * 71) % 89) / 88];
    worst = Math.max(worst, ...G.secondaryAt(SECONDARY, c).map((v, k) => Math.abs(v - F.secondaryAt(SECONDARY, c)[k])));
  }
  check(worst === 0, 'HSL secondary equal in both copies', worst);
  const w = 24; const h = 16;
  const planes = [0, 1, 2].map((c) => Float32Array.from({ length: w * h }, (_, i) => ((i * (7 + c * 13)) % 251))) as [Float32Array, Float32Array, Float32Array];
  const ea = G.applyEffects(planes, w, h, G.effectPlan(FX, h));
  const eb = F.applyEffects(planes, w, h, F.effectPlan(FX, h));
  check(ea.every((p, c) => p.every((v, i) => v === eb[c][i])), 'effects equal in both copies');
  const raw = { lift: { h: 400, a: 3, l: -9 }, curves: { m: [[0, 0], [1, 1]], g: [[2, 0.5], [0.5, -1], [0.1, 0.2]] }, hsl: { hue: 30, dh: 999 }, evil: 1 };
  check(JSON.stringify(G.cleanGrade(raw)) === JSON.stringify(F.cleanGrade(raw)), 'cleaning equal in both copies', G.cleanGrade(raw));
}

function schema(): void {
  const doc = (people: Record<string, unknown>) => { const r = sanitizeEditDoc({ clips: [{ id: 'c1', start: 0, end: 10 }], layouts: [{ id: 'l1', at: 0, kind: 'grid' }], people }, 10); if (!r.ok) throw new Error(r.message); return r.doc; };
  const neutral = doc({ [P1]: { camera: { grade: { lift: { h: 90, a: 0, l: 0 }, curves: { m: [[0, 0], [1, 1]] }, hsl: { hue: 40, width: 30, soft: 10, dh: 0, ds: 0, dl: 0 } }, effects: { blur: 0, glow: 0 } }, tileKeys: { camera: [] } } });
  check(docHashOf(neutral) === docHashOf(doc({ [P1]: {} })), 'neutral grade and effects, no tile keyframes: the same docHash as without', neutral.people[P1]);
  const d = doc({ [P1]: { camera: { grade: { gain: { h: 400, a: 3, l: -9 }, curves: { r: [[0, 0], [0.5, 0.7], [1, 1]], x: [[0, 1]] }, hsl: { hue: 30, width: 999, dh: 999 } }, effects: { blur: 5, vignette: -1, zap: 1 } } } });
  const cam = d.people[P1].camera;
  check(JSON.stringify(cam?.grade?.gain) === '{"h":40,"a":1,"l":-1}' && !!cam?.grade?.curves?.r && !('x' in (cam?.grade?.curves ?? {})), 'wheel clamped, unknown curve channel dropped', cam?.grade);
  check(cam?.grade?.hsl?.width === 180 && cam.grade.hsl.dh === 180, 'secondary held to its limits', cam?.grade?.hsl);
  check(JSON.stringify(cam?.effects) === '{"blur":1}', 'effects 0..1, off left out, unknown dropped', cam?.effects);
}

/** A mixed edit with none of the new settings: every ffmpeg argument hashed (measured on the commit before them). */
function oldGraph(): void {
  const r = sanitizeEditDoc({
    clips: [{ id: 'c1', start: 0, end: 4 }, { id: 'c2', start: 6, end: 9, speed: 2 }, { id: 'c3', start: 12, end: 14, reverse: true }],
    layouts: [{ id: 'l1', at: 0, kind: 'grid' }, { id: 'l2', at: 7, kind: 'pip', focus: P2 }],
    people: { [P1]: { camera: { exposure: 0.4, contrast: 0.2, saturation: -0.3, zoom: 1.4, fx: 0.3 }, screen: { rotate: 90, tint: 0.2 } }, [P2]: { camera: { crop: { t: 0.1, r: 0, b: 0, l: 0.1 } } } },
    zooms: [{ id: 'z1', start: 1, end: 3, scale: 1.6, ease: 0.5, person: P1 }],
  }, 20);
  if (!r.ok) throw new Error(r.message);
  const source = { people: [{ id: P1, name: 'A', video: { trackId: 'v1' }, screen: { trackId: 's1' }, audio: { trackId: 'a1' } }, { id: P2, name: 'B', video: { trackId: 'v2' }, audio: { trackId: 'a2' } }] };
  const plan = planTimeline(r.doc, source as unknown as Parameters<typeof planTimeline>[1], '720p');
  const args = planChunks(plan.segments).map((c) => chunkArgs(c, plan.canvas, (id) => `/in/${id}.mp4`, '/out.mp4').join(' ')).join('\n');
  const hash = createHash('sha256').update(args).digest('hex');
  // Re-pinned 2026-11-26 after the export codec work: it only reorders '-g 60' before '-frames:v' (same arguments).
  // Re-pinned 2026-12-12 for planChunks.ts PICTURE_INPUT: only '-colorspace bt709' before each picture input
  // (without it the hash is the earlier ee5ddc3a...f0ab0f5).
  check(hash === '5c64811b17a4b62d6d16741e82ad774a20f2c8fa4e7eaa60f5e6d9f544df0c47', 'an edit without the new settings: the same ffmpeg graph as before them', hash);
}

function ffmpeg(args: string[], input: Buffer): Buffer {
  const r = spawnSync('ffmpeg', ['-v', 'error', ...args], { input, maxBuffer: 1 << 26 });
  if (r.status !== 0) throw new Error(String(r.stderr));
  return r.stdout;
}
const rgbRun = (filter: string, input: Buffer, w: number, h: number) => ffmpeg(['-f', 'rawvideo', '-pix_fmt', 'rgb24', '-s', `${w}x${h}`, '-i', 'pipe:0', '-vf', filter, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', 'pipe:1'], input);

/** Every level on each channel (a 256 x 3 strip, channels mixed so each is tested against different others). */
function strip(): RGB[] {
  return Array.from({ length: 256 * 3 }, (_, i) => [i % 256, (i * 7 + 40) % 256, (i * 13 + 90) % 256] as RGB);
}

function channelsOnFfmpeg(): void {
  const px = strip();
  const filters = colorFilters({ grade: GRADE }).slice(1, -1).join(',');
  const out = rgbRun(`format=rgb24,${filters}`, Buffer.from(px.flat()), px.length, 1);
  const t = G.gradeTables(GRADE);
  let worst = 0;
  px.forEach((c, i) => { for (let k = 0; k < 3; k++) worst = Math.max(worst, Math.abs(out[i * 3 + k] - t[k][c[k]])); });
  check(worst === 0, 'curves + wheels: export = preview tables, every level', worst);
  say(`curves + wheels: export vs preview worst ${worst} levels over ${px.length * 3} samples`);
}

function secondaryOnFfmpeg(dir: string): void {
  const p = resolveGrade({ grade: { hsl: SECONDARY } }, dir, new Map()) as Picture;
  const px: RGB[] = [];
  for (let i = 0; i < 4096; i++) px.push([(i * 37) % 256, (i * 91 + 17) % 256, (i * 53 + 101) % 256]);
  const out = rgbRun(`format=rgb24,${colorFilters(p).slice(1, -1).join(',')}`, Buffer.from(px.flat()), px.length, 1);
  const lut = G.secondaryLut(SECONDARY);
  let preview = 0; let maths = 0; let sumP = 0;
  px.forEach((c, i) => {
    const raw = c.map((v) => v / 255) as RGB;
    const want = lutAt(lut, raw).map((v) => v * 255);
    const exact = G.secondaryAt(SECONDARY, raw).map((v) => v * 255);
    for (let k = 0; k < 3; k++) { const d = Math.abs(out[i * 3 + k] - want[k]); preview = Math.max(preview, d); sumP += d; maths = Math.max(maths, Math.abs(out[i * 3 + k] - exact[k])); }
  });
  check(preview <= 1, 'HSL secondary: export lut3d = preview tetrahedral read of the same LUT (within a level)', preview);
  check(maths <= 12, 'HSL secondary: the 33-point LUT stays near the exact maths', maths);
  say(`HSL secondary: export vs preview worst ${preview.toFixed(2)} levels (mean ${(sumP / (px.length * 3)).toFixed(3)}); LUT vs exact maths worst ${maths.toFixed(1)} levels`);
  const skin = G.secondaryAt(SECONDARY, [194 / 255, 150 / 255, 130 / 255]);
  const blue = G.secondaryAt(SECONDARY, [56 / 255, 61 / 255, 150 / 255]);
  check(Math.abs(skin[0] - 194 / 255) > 0.01 && Math.abs(blue[2] - 150 / 255) < 1e-9, 'the secondary moves skin and leaves blue alone');
}

/** A test frame: edges, a gradient and noise, so blurs and the vignette all show. */
function frame(w: number, h: number): [Float32Array, Float32Array, Float32Array] {
  return [0, 1, 2].map((c) => Float32Array.from({ length: w * h }, (_, i) => {
    const x = i % w; const y = Math.floor(i / w);
    const edge = x > w / 3 && x < (2 * w) / 3 && y > h / 4 && y < (3 * h) / 4 ? 200 : 40;
    return Math.round(Math.min(255, edge + (x * (c + 1)) % 40 + ((x * 31 + y * 17 + c * 7) % 11)));
  })) as [Float32Array, Float32Array, Float32Array];
}

function effectsOnFfmpeg(): void {
  const w = 192; const h = 108;
  const planes = frame(w, h);
  const cases: Array<[string, G.PictureEffects, number]> = [['blur', { blur: 0.6 }, 3], ['sharpen', { sharpen: 0.8 }, 3], ['glow', { glow: 0.7 }, 3], ['vignette', { vignette: 0.8 }, 1], ['all four', FX, 4]];
  // gbrp planes are stored G, B, R.
  const input = Buffer.concat([planes[1], planes[2], planes[0]].map((p) => Buffer.from(Array.from(p))));
  for (const [name, fx, tolerance] of cases) {
    const graph = effectStatements(fx, h, '0:v', 'o', 'c', true).join(';');
    const out = ffmpeg(['-f', 'rawvideo', '-pix_fmt', 'gbrp', '-s', `${w}x${h}`, '-i', 'pipe:0', '-filter_complex', graph, '-map', '[o]', '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'gbrp', 'pipe:1'], input);
    const want = G.applyEffects(planes, w, h, G.effectPlan(fx, h));
    const got = [out.subarray(2 * w * h, 3 * w * h), out.subarray(0, w * h), out.subarray(w * h, 2 * w * h)];
    let worst = 0; let sum = 0;
    for (let c = 0; c < 3; c++) for (let i = 0; i < w * h; i++) { const d = Math.abs(got[c][i] - want[c][i]); worst = Math.max(worst, d); sum += d; }
    const mean = sum / (3 * w * h);
    check(mean < 0.6 && worst <= tolerance, `effects: export = preview maths: ${name}`, { mean, worst });
    say(`${name.padEnd(9)} export vs preview maths mean ${mean.toFixed(3)} levels, worst ${worst}`);
  }
}

async function main(): Promise<void> {
  await twins();
  schema();
  oldGraph();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'grade-check-'));
  try {
    channelsOnFfmpeg();
    secondaryOnFfmpeg(dir);
    effectsOnFfmpeg();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
  process.stdout.write(`${pass} passed, ${fail} failed\n`);
  process.exit(fail ? 1 : 0);
}
void main();
