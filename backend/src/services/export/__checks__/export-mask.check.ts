// Shape masks and keyed added videos (edit-mask-chroma-stabilize): utils/shapeMask.ts, ../maskFilter.ts,
// ../overlayMedia.ts keyedScale.
//
//   run (from backend/):  npx tsx src/services/export/__checks__/export-mask.check.ts
//   needs: ffmpeg.
//
// Asserts: masks and overlay keys are cleaned (clamped, unknown dropped, a key only on a video, a mask only on an
// image or video) and an untouched edit keeps its docHash; the backend maths equals the editor's twin
// (frontend/lib/edit/shapeMask.ts) pixel for pixel; ffmpeg geq running maskExpr draws the very levels maskLevel
// gives; the chunk graph masks only the tile that asks for it and a rendered masked tile shows the canvas outside
// the shape and the picture inside it; a keyed overlay frame decodes see-through on the screen and opaque on the subject.

import { spawnSync } from 'child_process';
import { execFileSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { docHashOf } from '../../../utils/docHash';
import { sanitizeEditDoc, type EditDoc } from '../../../utils/editSchema';
import * as back from '../../../utils/shapeMask';
import { maskFilters } from '../maskFilter';
import { keyedScale } from '../overlayMedia';
import { chunkArgs, planChunks } from '../planChunks';
import { planTimeline } from '../planTimeline';

type Twin = typeof back;
const FRONTEND = '../../../../../frontend/lib/edit/shapeMask';

let pass = 0;
let fail = 0;
function check(cond: boolean, name: string, detail?: unknown): void {
  if (cond) pass++;
  else { fail++; process.stdout.write(`  FAIL ${name}${detail !== undefined ? ` — ${JSON.stringify(detail)}` : ''}\n`); }
}
const P1 = 'aaaaaaaaaaaaaaaaaaaaaaaa';
function doc(input: Record<string, unknown>, duration = 100): EditDoc {
  const r = sanitizeEditDoc({ clips: [{ id: 'c1', start: 0, end: duration }], layouts: [{ id: 'l1', at: 0, kind: 'solo' }], ...input }, duration);
  if (!r.ok) throw new Error(r.message);
  return r.doc;
}
const ff = (args: string[], input?: Buffer): Buffer => {
  const r = spawnSync('ffmpeg', ['-v', 'error', ...args], { input, maxBuffer: 256 * 1024 * 1024 });
  if (r.status !== 0) throw new Error(r.stderr.toString());
  return r.stdout;
};

const layer = (type: string) => ({ id: 'L', type, name: type, x: 10, y: 10, w: 40, h: 40, rotation: 0, crop: { t: 0, r: 0, b: 0, l: 0 }, opacity: 1, radius: 0, visible: true, locked: false, props: type === 'text' ? { text: 'Hi' } : { src: '/api/setups/assets/a.mp4' } });

function schema(): void {
  const base = doc({ people: { [P1]: {} } });
  check(docHashOf(doc({ people: { [P1]: { camera: { mask: { shape: 'star' } } } } })) === docHashOf(base), 'an unknown shape (Off) is dropped: same docHash as untouched');
  const m = doc({ people: { [P1]: { camera: { mask: { shape: 'rounded', x: -5, y: 0.2, w: 9, h: 0.3, feather: 2, radius: -1, invert: 'yes', extra: 1 } } } } }).people[P1].camera?.mask;
  check(JSON.stringify(m) === JSON.stringify({ shape: 'rounded', x: -1, y: 0.2, w: 1, h: 0.3, feather: 0.5, radius: 0 }), 'mask clamped, invert only when true, unknown keys dropped', m);
  const screen = doc({ people: { [P1]: { screen: { mask: { shape: 'ellipse', x: 0, y: 0, w: 1, h: 1, feather: 0, invert: true } } } } }).people[P1].screen?.mask;
  check(screen?.shape === 'ellipse' && screen.invert === true, 'a shared screen keeps a mask', screen);
  const span = { start: 0, end: 5 };
  const ov = doc({ overlays: [
    { id: 'a', ...span, layer: layer('video'), mask: { shape: 'rect', x: 0, y: 0, w: 0.5, h: 0.5, feather: 0.1 }, key: { color: '#00FF00', similarity: 9, smoothness: 0.1, spill: 0.2, x: 1 } },
    { id: 'b', ...span, layer: { ...layer('image'), id: 'L2' }, mask: { shape: 'ellipse' }, key: { color: '#00ff00' } },
    { id: 'c', ...span, layer: { ...layer('text'), id: 'L3' }, mask: { shape: 'ellipse' } },
  ] }).overlays;
  check(ov[0].mask?.shape === 'rect' && JSON.stringify(ov[0].key) === JSON.stringify({ color: '#00ff00', similarity: 0.6, smoothness: 0.1, spill: 0.2 }), 'a video overlay keeps its mask and a clamped key', ov[0]);
  check(ov[1].mask?.shape === 'ellipse' && !ov[1].key, 'an image keeps a mask, never a key', ov[1]);
  check(!ov[2].mask && !ov[2].key, 'a text layer keeps neither', ov[2]);
}

const MASKS: back.ShapeMask[] = [
  { shape: 'rect', x: 0.1, y: 0.2, w: 0.5, h: 0.6, feather: 0 },
  { shape: 'rounded', x: -0.2, y: 0.1, w: 0.9, h: 0.5, feather: 0.08, radius: 0.3 },
  { shape: 'ellipse', x: 0.15, y: 0.1, w: 0.7, h: 0.8, feather: 0.05, invert: true },
  { shape: 'ellipse', x: 0.4, y: 0.4, w: 0.1, h: 0.5, feather: 0.2 },
];

async function twins(): Promise<void> {
  const front = (await import(FRONTEND)) as Twin;
  const inputs: unknown[] = [undefined, { shape: 'rect' }, { shape: 'rounded', radius: 3 }, ...MASKS, { shape: 'ellipse', w: -1, x: 'a' }];
  check(inputs.every((v) => JSON.stringify(front.cleanMask(v)) === JSON.stringify(back.cleanMask(v))), 'cleanMask equal in both copies');
  check(MASKS.every((m) => Buffer.from(front.maskLevels(m, 97, 61)).equals(Buffer.from(back.maskLevels(m, 97, 61)))), 'mask levels equal in both copies');
  check(MASKS.every((m) => front.maskExpr(m, 320, 180) === back.maskExpr(m, 320, 180)), 'mask expression equal in both copies');
}

/** ffmpeg geq with maskExpr against maskLevels, every pixel. */
function geqMatches(): void {
  const W = 320; const H = 180;
  let worst = 0;
  for (const m of MASKS) {
    const got = ff(['-f', 'lavfi', '-i', `color=c=black:s=${W}x${H}:r=1,trim=end_frame=1,format=gray,geq=lum='${back.maskExpr(m, W, H)}'`, '-f', 'rawvideo', '-pix_fmt', 'gray', 'pipe:1']);
    const want = back.maskLevels(m, W, H);
    for (let i = 0; i < want.length; i++) worst = Math.max(worst, Math.abs(want[i] - got[i]));
  }
  check(worst <= 1, 'geq draws the levels maskLevel gives (8-bit)', worst);
  const g = back.maskGeometry(MASKS[2], W, H);
  check(back.maskLevel(g, 160, 90) === 0 && back.maskLevel(g, 2, 2) === 255, 'inverted ellipse: clear in the middle, solid in the corner');
}

function graph(): void {
  const source = { people: [{ id: P1, name: 'A', video: { trackId: 't1', url: '', format: 'mp4', duration: 100 } }] };
  const argsOf = (d: EditDoc) => chunkArgs(planChunks(planTimeline(d, source, '720p').segments)[0], { w: 1280, h: 720 }, (t) => `/in/${t}.mp4`, '/tmp/o.mp4').join(' ');
  check(!/geq=lum|alphaextract/.test(argsOf(doc({ clips: [{ id: 'c', start: 0, end: 2 }] }))), 'an edit without a mask draws exactly as before');
  const masked = argsOf(doc({ clips: [{ id: 'c', start: 0, end: 2 }], people: { [P1]: { camera: { mask: MASKS[2] } } } }));
  check(/geq=lum='floor\(255\*\(1-clip/.test(masked) && /blend=all_mode=multiply/.test(masked) && /alphamerge/.test(masked), 'a masked camera: mask drawn once, multiplied into the tile\'s opacity');
  check(maskFilters({ kind: 'voice', w: 10, h: 10, picture: { mask: MASKS[0] } }, 'a', 'b', 'x', 30).length === 0, 'a voice tile has no mask');
}

/** A red camera with a rectangle mask over the black canvas: red inside, the canvas outside, the soft edge between. */
function maskRender(dir: string): void {
  const file = path.join(dir, 'red.mp4');
  ff(['-y', '-f', 'lavfi', '-i', 'color=c=0xD02020:s=1280x720:r=30', '-t', '1', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', file]);
  const source = { people: [{ id: P1, name: 'A', video: { trackId: 't1', url: '', format: 'mp4', duration: 1 } }] };
  const mask: back.ShapeMask = { shape: 'rect', x: 0.25, y: 0.25, w: 0.5, h: 0.5, feather: 0.1 };
  const plan = planTimeline(doc({ clips: [{ id: 'c', start: 0, end: 0.5 }], people: { [P1]: { camera: { mask } } } }, 1), source, '720p');
  const out = path.join(dir, 'masked.mp4');
  execFileSync('ffmpeg', chunkArgs(planChunks(plan.segments)[0], plan.canvas, () => file, out), { stdio: 'pipe' });
  const W = plan.canvas.w; const H = plan.canvas.h;
  const rgb = ff(['-i', out, '-frames:v', '1', '-vf', 'scale=in_color_matrix=bt709:flags=accurate_rnd+full_chroma_int,format=rgb24', '-f', 'rawvideo', 'pipe:1']);
  const at = (x: number, y: number) => { const o = (y * W + x) * 3; return [rgb[o], rgb[o + 1], rgb[o + 2]]; };
  const mid = at(W / 2, H / 2); const corner = at(4, 4);
  check(mid[0] > 180 && mid[1] < 60, 'masked tile: the picture inside the shape', mid);
  check(corner[0] < 30 && corner[1] < 30 && corner[2] < 30, 'masked tile: the canvas outside the shape', corner);
  const t = plan.segments[0].tiles[0];
  const g = back.maskGeometry(mask, t.w, t.h);
  const lx = Math.round(g.cx - g.a); const ly = Math.round(g.cy);
  const level = back.maskLevel(g, lx, ly) / 255;
  const edge = at(t.x + lx, t.y + ly)[0];
  // Between the canvas (just outside the soft edge) and the picture (just inside), by the mask's level.
  const outside = at(t.x + lx - 60, t.y + ly)[0]; const inside = mid[0];
  const want = outside + (inside - outside) * level;
  check(Math.abs(edge - want) < 8, 'masked tile: the soft edge follows the mask level', { edge, want: Math.round(want) });
}

/** A green frame with a warm square, decoded the way a keyed overlay's frames are. */
function keyedFrame(dir: string): void {
  const file = path.join(dir, 'broll.mp4');
  ff(['-y', '-f', 'lavfi', '-i', 'color=c=0x0AB140:s=320x180:r=30', '-t', '1', '-vf', 'drawbox=x=120:y=50:w=80:h=80:color=0xC88C6E:t=fill,format=yuv420p', '-c:v', 'libx264', '-crf', '12', file]);
  const vf = `fps=30:start_time=0,${keyedScale({ color: '#0ab140', similarity: 0.1, smoothness: 0.08, spill: 0.6 }, { w: 320, h: 180 })}`;
  const rgba = ff(['-i', file, '-frames:v', '1', '-vf', vf, '-f', 'rawvideo', '-pix_fmt', 'rgba', 'pipe:1']);
  const px = (x: number, y: number) => { const o = (y * 320 + x) * 4; return [rgba[o], rgba[o + 1], rgba[o + 2], rgba[o + 3]]; };
  check(px(10, 10)[3] === 0, 'keyed overlay frame: the screen is see-through', px(10, 10));
  const s = px(160, 90);
  check(s[3] === 255 && Math.abs(s[0] - 200) < 14 && Math.abs(s[1] - 140) < 14, 'keyed overlay frame: the subject is opaque and keeps its colour', s);
  check(keyedScale(undefined, { w: 2, h: 2 }) === 'scale=2:2:flags=lanczos', 'an unkeyed overlay decodes exactly as before');
}

async function main(): Promise<void> {
  schema();
  await twins();
  geqMatches();
  graph();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cue-mask-'));
  try { maskRender(dir); keyedFrame(dir); } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  process.stdout.write(`export-mask: ${pass} passed, ${fail} failed\n`);
  process.exit(fail ? 1 : 0);
}

void main();
