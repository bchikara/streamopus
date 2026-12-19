// Picture settings and punch-ins: how they are stored (../../../utils/pictureSchema.ts via editSchema),
// how the export plans them (../planPicture.ts, ../planTimeline.ts) and draws them (../pictureFilter.ts).
//
//   run (from backend/):  npx tsx src/services/export/__checks__/export-picture.check.ts
//
// Asserts: bad values are clamped or dropped, neutral settings are left out and an untouched edit
// keeps its docHash; the backend maths equals the editor's (frontend/lib/edit/picture.ts) on a grid
// of inputs; segments split where a punch-in moves and carry it; and, with ffmpeg on a lossless
// test picture, the export's colour equals the maths (per channel, in 8-bit levels) and the export's
// window (crop, rotate, zoom, focus, punch-in mid-move) shows the same part of the picture as the
// preview's `placement` (edges within a few source pixels).

import { spawnSync } from 'child_process';
import { docHashOf } from '../../../utils/docHash';
import { sanitizeEditDoc, type EditDoc } from '../../../utils/editSchema';
import * as back from '../../../utils/picture';
import { colorFilters, pictureFilters, type PictureTile } from '../pictureFilter';
import { planTimeline } from '../planTimeline';

type Twin = typeof back;
const FRONTEND = '../../../../../frontend/lib/edit/picture';

let pass = 0;
let fail = 0;
function check(cond: boolean, name: string, detail?: unknown): void {
  if (cond) pass++;
  else { fail++; process.stdout.write(`  FAIL ${name}${detail !== undefined ? ` — ${JSON.stringify(detail)}` : ''}\n`); }
}
const P1 = 'aaaaaaaaaaaaaaaaaaaaaaaa';
const P2 = 'bbbbbbbbbbbbbbbbbbbbbbbb';
function doc(input: Record<string, unknown>, duration = 100): EditDoc {
  const r = sanitizeEditDoc({ clips: [{ id: 'c1', start: 0, end: duration }], layouts: [{ id: 'l1', at: 0, kind: 'grid' }], ...input }, duration);
  if (!r.ok) throw new Error(r.message);
  return r.doc;
}

function schema(): void {
  const base = doc({ people: { [P1]: {} } });
  const neutral = doc({ people: { [P1]: { camera: { exposure: 0, wb: [1, 1, 1], zoom: 1, fx: 0.5, crop: { t: 0, r: 0, b: 0, l: 0 } } } }, zooms: [] });
  check(docHashOf(neutral) === docHashOf(base) && !('zooms' in neutral), 'neutral settings and no punch-ins: the same docHash as without them', neutral);
  const d = doc({ people: { [P1]: { camera: { exposure: 9, contrast: -5, wb: [9, 0, 1], rotate: 45, flipH: 'yes', crop: { t: 0.8, b: 0.8, l: 0.1 }, zoom: 9, fx: 2, evil: 1 }, screen: { rotate: 90 }, bySource: { [P2]: { camera: { saturation: 0.5 } }, nope: { camera: { tint: 1 } } } } },
    zooms: [{ id: 'z1', start: 50, end: 40, scale: 2 }, { id: 'z2', start: 10, end: 20, scale: 9, person: 'x', ease: 5 }, { start: 30, end: 200, scale: 1.5, person: P1.toUpperCase() }] });
  const cam = d.people[P1].camera;
  check(cam?.exposure === 2 && cam.contrast === -1 && JSON.stringify(cam.wb) === '[2.5,0.4,1]', 'colour clamped', cam);
  check(cam?.rotate === undefined && cam?.flipH === undefined && !('evil' in (cam ?? {})), 'bad rotation, non-boolean flip and unknown keys dropped', cam);
  check(cam?.crop?.t === 0.45 && cam.crop.b === 0.45 && cam.crop.l === 0.1 && cam.zoom === 4 && cam.fx === 1, 'crop edges at most 0.45 each, zoom 1..4, focus 0..1', cam);
  check(d.people[P1].screen?.rotate === 90 && Object.keys(d.people[P1].bySource ?? {}).join() === P2, 'screen kept; per-source settings only under a source id', d.people[P1]);
  const z = d.zooms ?? [];
  check(z.length === 2 && z[0].id === 'z2' && z[0].scale === 3 && z[0].ease === 2 && !z[0].person && z[1].end === 100 && z[1].person === P1, 'punch-ins: empty span dropped, scale 1.05..3, ease 0..2, bad person dropped, held to the axis, sorted', z);
}

async function twins(): Promise<void> {
  const front = (await import(FRONTEND)) as Twin;
  const pics: back.Picture[] = [{}, { exposure: 1.3, contrast: 0.4, saturation: -0.6 }, { temperature: -0.7, tint: 0.5, brightness: 0.6, wb: [1.2, 0.95, 0.8] }, { rotate: 90, crop: { t: 0.1, r: 0.2, b: 0, l: 0.05 }, zoom: 1.7, fx: 0.2, fy: 0.9 }];
  let worst = 0;
  for (const p of pics) {
    for (let i = 0; i <= 20; i++) {
      const x = i / 20;
      const a = back.applyColor(p, [x, 1 - x, x * x]);
      const b = front.applyColor(p, [x, 1 - x, x * x]);
      worst = Math.max(worst, ...a.map((v, k) => Math.abs(v - b[k])));
    }
    for (const fit of ['cover', 'contain'] as const) {
      const a = back.placement(p, { w: 1280, h: 720 }, { w: 640, h: 700 }, fit, p.zoom ?? 1, { fx: p.fx ?? 0.5, fy: p.fy ?? 0.5 });
      const b = front.placement(p, { w: 1280, h: 720 }, { w: 640, h: 700 }, fit, p.zoom ?? 1, { fx: p.fx ?? 0.5, fy: p.fy ?? 0.5 });
      check(JSON.stringify(a) === JSON.stringify(b), `placement equal (${fit})`, { a, b });
    }
  }
  check(worst === 0, 'colour maths equal in both copies', worst);
  const zs: back.EditZoom[] = [{ id: 'a', start: 2, end: 6, scale: 1.5, ease: 0.5, fx: 0.3 }, { id: 'b', start: 4, end: 5, scale: 2, person: P2 }];
  for (let t = 0; t < 8; t += 0.1) check(JSON.stringify(back.viewAt({ zoom: 1.2 }, zs, P2, t)) === JSON.stringify(front.viewAt({ zoom: 1.2 }, zs, P2, t)), `viewAt equal at ${t.toFixed(1)}`);
  check(back.punchAmount(zs[0], 2) === 0 && back.punchAmount(zs[0], 2.25) === 0.5 && back.punchAmount(zs[0], 4) === 1 && back.punchAmount(zs[0], 6) === 0, 'punch moves in over its ease, out before its end');
}

function planner(): void {
  const source = { people: [{ id: P1, name: 'A', video: { trackId: 't1', url: '', format: 'mp4', duration: 100 } }, { id: P2, name: 'B', video: { trackId: 't2', url: '', format: 'mp4', duration: 100 } }] };
  const untouched = planTimeline(doc({}), source, '720p');
  check(untouched.segments.every((s) => s.tiles.every((t) => !t.picture && !t.punch)), 'untouched edit: tiles carry nothing new');
  const d = doc({ people: { [P1]: { camera: { exposure: 0.5 } } }, zooms: [{ id: 'z', start: 10, end: 20, scale: 1.5, person: P1, ease: 0.5 }] });
  const plan = planTimeline(d, source, '720p');
  const starts = plan.segments.map((s) => Math.round(s.srcStart * 1000) / 1000);
  check(JSON.stringify(starts) === JSON.stringify([0, 10, 10.5, 19.5, 20]), 'split where the punch-in starts, stops moving in, starts moving out, ends', starts);
  const inPunch = plan.segments[2].tiles;
  check(inPunch.find((t) => t.personId === P1)?.punch?.id === 'z' && !inPunch.find((t) => t.personId === P2)?.punch, 'only the punched person carries it', inPunch);
  check(plan.segments.every((s) => s.tiles.find((t) => t.personId === P1)?.picture?.exposure === 0.5), 'colour on every segment of that person');
  check(plan.totalFrames === 3000 && plan.segments.reduce((n, s) => n + s.frames, 0) === 3000, 'no frame lost to the splits');
}

/* ---------------------------------------------------------------- ffmpeg */

const W = 320;
const H = 180;
/** A lossless test picture: red follows x, green follows y, blue a fixed pattern. */
function testPicture(): Buffer {
  const b = Buffer.alloc(W * H * 3);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const o = (y * W + x) * 3; b[o] = Math.round((x / (W - 1)) * 255); b[o + 1] = Math.round((y / (H - 1)) * 255); b[o + 2] = (x * 7 + y * 3) % 256; }
  return b;
}

function run(filter: string, input: Buffer, w: number, h: number, outW: number, outH: number, pix = 'rgb24', frames = 1): Buffer {
  const r = spawnSync('ffmpeg', ['-v', 'error', '-f', 'rawvideo', '-pix_fmt', pix, '-s', `${w}x${h}`, '-r', '30', '-i', 'pipe:0', '-filter_complex', filter, '-map', '[o]', '-frames:v', String(frames), '-f', 'rawvideo', '-pix_fmt', 'rgb24', 'pipe:1'], { input, maxBuffer: 64 * 1024 * 1024 });
  if (r.status !== 0) throw new Error(String(r.stderr));
  return r.stdout.subarray(r.stdout.length - outW * outH * 3);
}

/** The export's colour filters against the maths, on every 8-bit level of each channel. */
function colourOnFfmpeg(): void {
  const ramp = Buffer.alloc(256 * 2 * 3);
  for (let i = 0; i < 256; i++) for (let row = 0; row < 2; row++) { const o = (row * 256 + i) * 3; ramp[o] = i; ramp[o + 1] = 255 - i; ramp[o + 2] = (i * 3) % 256; }
  const cases: back.Picture[] = [{ exposure: 0.8 }, { contrast: 0.5, brightness: -0.4 }, { temperature: 0.6, tint: -0.4, saturation: 0.5 }, { wb: [1.3, 1, 0.75], saturation: -1 }];
  for (const p of cases) {
    // In and out of RGB is the export's own step; here the source is RGB already, so only the colour filters between are tested.
    const filters = colorFilters(p).slice(1, -1).join(',');
    const out = run(`[0:v]format=rgb24,${filters}[o]`, ramp, 256, 2, 256, 2);
    let worst = 0;
    for (let i = 0; i < 256; i++) {
      const want = back.applyColor(p, [i / 255, (255 - i) / 255, ((i * 3) % 256) / 255]).map((v) => v * 255);
      for (let k = 0; k < 3; k++) worst = Math.max(worst, Math.abs(out[i * 3 + k] - want[k]));
    }
    check(worst <= 2, `export colour equals the maths within 2 levels (8-bit steps between the curve and the matrix): ${JSON.stringify(p)}`, worst);
    process.stdout.write(`  colour ${JSON.stringify(p)}: worst ${worst.toFixed(2)} levels\n`);
  }
}

/** Which source pixel the export shows at a tile pixel (from the test picture's red and green). */
function sourceAt(out: Buffer, ow: number, x: number, y: number): { x: number; y: number } {
  const o = (y * ow + x) * 3;
  return { x: (out[o] / 255) * (W - 1), y: (out[o + 1] / 255) * (H - 1) };
}

function windowOnFfmpeg(): void {
  const pic = testPicture();
  const cases: Array<{ name: string; tile: PictureTile }> = [
    { name: 'crop + zoom + focus', tile: { kind: 'camera', w: 200, h: 200, picture: { crop: { t: 0.1, r: 0.2, b: 0.05, l: 0.1 }, zoom: 1.5, fx: 0.2, fy: 0.7 } } },
    { name: 'zoom, focus at the right edge', tile: { kind: 'camera', w: 320, h: 180, picture: { zoom: 2, fx: 1, fy: 0.5 } } },
    { name: 'punch-in held', tile: { kind: 'camera', w: 160, h: 90, picture: { fy: 0.6 }, punch: { id: 'z', start: 0, end: 10, scale: 1.6, fx: 0.7, fy: 0.3 } } },
  ];
  for (const c of cases) {
    const filters = pictureFilters(c.tile, 'in', 'o', 1, 1, 'q').join(';');
    const out = run(`[0:v]null[in];${filters}`, pic, W, H, c.tile.w, c.tile.h);
    const v = back.viewAt(c.tile.picture, c.tile.punch ? [c.tile.punch] : [], 'x', 1);
    const want = back.placement(c.tile.picture, { w: W, h: H }, c.tile, 'cover', v.zoom, v);
    const tl = sourceAt(out, c.tile.w, 2, 2);
    const br = sourceAt(out, c.tile.w, c.tile.w - 3, c.tile.h - 3);
    const k = want.crop.w / c.tile.w;
    const wantTl = { x: want.crop.x + 2.5 * k, y: want.crop.y + 2.5 * k };
    const wantBr = { x: want.crop.x + want.crop.w - 2.5 * k, y: want.crop.y + want.crop.h - 2.5 * k };
    const err = Math.max(Math.abs(tl.x - wantTl.x), Math.abs(tl.y - wantTl.y), Math.abs(br.x - wantBr.x), Math.abs(br.y - wantBr.y));
    check(err <= 3, `export window = preview window (${c.name}), within 3 source px`, { tl, wantTl, br, wantBr });
    process.stdout.write(`  window ${c.name}: worst edge ${err.toFixed(2)} source px\n`);
  }
  // Rotated 90 degrees: the tile's top-left shows the source's bottom-left (a phone stored on its side, turned upright).
  const rot = run(`[0:v]null[in];${pictureFilters({ kind: 'camera', w: 90, h: 160, picture: { rotate: 90 } }, 'in', 'o', 0, 1, 'q').join(';')}`, pic, W, H, 90, 160);
  const r0 = sourceAt(rot, 90, 1, 1);
  check(r0.y > H - 12, 'rotate 90: top-left of the tile is the bottom of the source', r0);
}

/** A punch-in moving in: frame by frame the window shrinks as the maths says. */
function movingOnFfmpeg(): void {
  // Grey follows x here, and the result is read as brightness: the picture ends in 4:2:0, where only brightness keeps
  // full detail (reading it back as RGB smears the edge by a pixel or two).
  const pic = Buffer.alloc(W * H * 3);
  for (let i = 0; i < W * H; i++) pic.fill(Math.round(((i % W) / (W - 1)) * 255), i * 3, i * 3 + 3);
  const frames = 15;
  const input = Buffer.concat(Array.from({ length: frames }, () => pic));
  const tile: PictureTile = { kind: 'camera', w: 160, h: 90, punch: { id: 'z', start: 0, end: 10, scale: 2, ease: 0.5 } };
  const filters = pictureFilters(tile, 'in', 'o', 0, frames, 'q').join(';');
  const r = spawnSync('ffmpeg', ['-v', 'error', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-s', `${W}x${H}`, '-r', '30', '-i', 'pipe:0', '-filter_complex', `[0:v]setpts=PTS-STARTPTS[in];${filters}`, '-map', '[o]', '-f', 'rawvideo', '-pix_fmt', 'gray', 'pipe:1'], { input, maxBuffer: 64 * 1024 * 1024 });
  const size = 160 * 90;
  const xAt = (out: Buffer, x: number) => (out[x] / 255) * (W - 1);
  let worst = 0;
  for (let n = 0; n < frames; n++) {
    const out = r.stdout.subarray(n * size, (n + 1) * size);
    const v = back.viewAt(undefined, [tile.punch as back.EditZoom], 'x', n / 30);
    const want = back.placement(undefined, { w: W, h: H }, tile, 'cover', v.zoom, v);
    // In tile pixels, from the centres of the first and last pixel.
    const k = want.crop.w / 160;
    worst = Math.max(worst, Math.abs(xAt(out, 0) - (want.crop.x + k / 2)) / k, Math.abs(xAt(out, 159) - (want.crop.x + want.crop.w - k / 2)) / k);
  }
  check(r.status === 0 && worst <= 2, 'moving punch-in: every frame within 2 output px of the maths', worst);
  process.stdout.write(`  moving punch-in: worst edge ${worst.toFixed(2)} output px over ${frames} frames\n`);
}

async function main(): Promise<void> {
  schema();
  await twins();
  planner();
  colourOnFfmpeg();
  windowOnFfmpeg();
  movingOnFfmpeg();
  process.stdout.write(`${pass} passed, ${fail} failed\n`);
  process.exit(fail ? 1 : 0);
}
void main();
