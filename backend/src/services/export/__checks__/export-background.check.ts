// Background removal and green screen (../../../utils/background.ts, ../backgroundFilter.ts, ../backgroundMasks.ts).
//
//   run (from backend/):  npx tsx src/services/export/__checks__/export-background.check.ts
//   needs: ffmpeg. Optional: BG_CLIP=<a short clip with a person> also runs the AI masks through headless
//   Chromium (needs the Chromium headless shell) and reports their speed; BG_RES=1080p draws at 1080p.
//
// Asserts: settings are cleaned (clamped, unknown dropped, screens never keep one) and an untouched edit keeps
// its docHash; the backend maths equals the editor's twin (frontend/lib/edit/background.ts); the model file is
// the same in both places; ffmpeg's chromakey and despill equal the shared maths pixel by pixel on synthetic
// frames; the chunk graph keys, masks and composites only the tiles that ask for it; and a generated
// green-screen take rendered through the real chunk path comes out with no green left in the background, a
// thin edge, the person intact and the spill on the edge pulled down.

import { execFileSync, spawnSync } from 'child_process';
import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { docHashOf } from '../../../utils/docHash';
import { sanitizeEditDoc, type EditDoc } from '../../../utils/editSchema';
import * as back from '../../../utils/background';
import { keyFilters } from '../backgroundFilter';
import { chunkArgs, planChunks } from '../planChunks';
import { planTimeline } from '../planTimeline';

type Twin = typeof back;
const FRONTEND = '../../../../../frontend/lib/edit/background';
const ROOT = path.resolve(__dirname, '../../../../..');

let pass = 0;
let fail = 0;
function check(cond: boolean, name: string, detail?: unknown): void {
  if (cond) pass++;
  else { fail++; process.stdout.write(`  FAIL ${name}${detail !== undefined ? ` — ${JSON.stringify(detail)}` : ''}\n`); }
}
const note = (s: string) => process.stdout.write(`  ${s}\n`);
const P1 = 'aaaaaaaaaaaaaaaaaaaaaaaa';
function doc(input: Record<string, unknown>, duration = 100): EditDoc {
  const r = sanitizeEditDoc({ clips: [{ id: 'c1', start: 0, end: duration }], layouts: [{ id: 'l1', at: 0, kind: 'solo' }], ...input }, duration);
  if (!r.ok) throw new Error(r.message);
  return r.doc;
}

function schema(): void {
  const base = doc({ people: { [P1]: {} } });
  check(docHashOf(doc({ people: { [P1]: { camera: { bg: { mode: 'off' } } } } })) === docHashOf(base), 'an unknown mode (Off) is dropped: same docHash as untouched');
  const d = doc({ people: { [P1]: { camera: { bg: { mode: 'blur', blur: 9, method: 'key', key: { color: '#00FF00', similarity: 5, smoothness: -1, spill: 0.3, extra: 1 } } }, screen: { bg: { mode: 'blur' } } } } });
  const bg = d.people[P1].camera?.bg;
  check(JSON.stringify(bg) === JSON.stringify({ mode: 'blur', method: 'key', key: { color: '#00ff00', similarity: 0.6, smoothness: 0, spill: 0.3 }, blur: 1 }), 'blur and key clamped, colour lower-cased, unknown keys dropped', bg);
  check(!d.people[P1].screen, 'a shared screen never keeps a background');
  const evil = doc({ people: { [P1]: { camera: { bg: { mode: 'image', image: 'https://evil.example/x.png' } } } } }).people[P1].camera?.bg;
  check(evil?.mode === 'image' && !('image' in evil), 'an image that is not a stored asset is dropped (the mode stays, drawn plain)', evil);
  const img = doc({ people: { [P1]: { camera: { bg: { mode: 'image', image: '/api/setups/assets/abc-1.png' } } } } }).people[P1].camera?.bg;
  check(img?.image === '/api/setups/assets/abc-1.png' && !img.method, 'a stored image is kept; AI is the default method', img);
  const own = doc({ people: { [P1]: { bySource: { ['b'.repeat(24)]: { camera: { bg: { mode: 'canvas' } } } } } } });
  check(own.people[P1].bySource?.['b'.repeat(24)]?.camera?.bg?.mode === 'canvas', 'per added source settings keep a background');
}

async function twins(): Promise<void> {
  const front = (await import(FRONTEND)) as Twin;
  const inputs: unknown[] = [undefined, { mode: 'color' }, { mode: 'color', color: '#ABCDEF' }, { mode: 'image' }, { mode: 'blur', method: 'key' }, { mode: 'canvas', method: 'key', key: { color: '#0000ff', similarity: 0.2, smoothness: 0.1, spill: 1 } }];
  check(inputs.every((v) => JSON.stringify(front.cleanBackground(v)) === JSON.stringify(back.cleanBackground(v))), 'cleanBackground equal in both copies');
  let same = true;
  for (let i = 0; i <= 50; i++) {
    const x = i / 50;
    same = same && front.edgeAlpha(x) === back.edgeAlpha(x) && front.keyAlpha(x, 0.1, 0.08) === back.keyAlpha(x, 0.1, 0.08);
    same = same && JSON.stringify(front.despill([x, 1 - x, x / 2], 0.7, 'green')) === JSON.stringify(back.despill([x, 1 - x, x / 2], 0.7, 'green'));
  }
  for (const h of ['#00b140', '#0047bb', '#123456']) same = same && JSON.stringify(front.keyYuv(h)) === JSON.stringify(back.keyYuv(h)) && front.spillType(h) === back.spillType(h);
  const a = Uint8Array.from({ length: 1000 }, (_, i) => (i * 37) % 256);
  const b = Uint8Array.from({ length: 1000 }, (_, i) => (i * 91 + 7) % 256);
  same = same && Buffer.from(front.steadyMask(a, Uint8Array.from(b))).equals(Buffer.from(back.steadyMask(a, Uint8Array.from(b))));
  check(same, 'mask, key and spill maths equal in both copies');
  const steady = back.steadyMask(Uint8Array.of(100, 100, 100, 0), Uint8Array.of(110, 160, 90, 255));
  check(steady[0] === 106 && steady[1] === 158 && steady[2] === 94 && steady[3] === 255, 'a small change is damped (flicker), a large one followed at once (motion)', [...steady]);
  check(back.edgeAlpha(back.EDGE.lo) === 0 && back.edgeAlpha(back.EDGE.hi) === 1 && back.edgeAlpha(0.5 * (back.EDGE.lo + back.EDGE.hi)) === 0.5, 'edge opacity: 0 at the low end, 1 at the high end');
  const hash = (f: string) => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');
  check(hash(path.join(ROOT, 'backend/assets/segmentation/selfie_segmenter.tflite')) === hash(path.join(ROOT, 'frontend/public/mediapipe/selfie_segmenter.tflite')), 'preview and export load the same model file');
  const fv = /VISION_VERSION = '([\d.]+)'/.exec(fs.readFileSync(path.join(ROOT, 'frontend/components/tape/edit/background/segmenter.ts'), 'utf8'))?.[1];
  const nv = (JSON.parse(fs.readFileSync(path.join(path.dirname(require.resolve('@mediapipe/tasks-vision', { paths: [path.join(ROOT, 'backend')] })), 'package.json'), 'utf8')) as { version: string }).version;
  check(fv === nv, 'the preview loads the tasks-vision version the export runs', { preview: fv, export: nv });
}

const ff = (args: string[], input?: Buffer): Buffer => {
  const r = spawnSync('ffmpeg', ['-v', 'error', ...args], { input, maxBuffer: 256 * 1024 * 1024 });
  if (r.status !== 0) throw new Error(r.stderr.toString());
  return r.stdout;
};

/** ffmpeg chromakey and despill against the shared maths, on synthetic frames. */
function keyMaths(): void {
  const W = 64;
  const H = 48;
  const yuv = Buffer.alloc(W * H * 3);
  for (let i = 0; i < W * H; i++) {
    const x = i % W; const y = Math.floor(i / W);
    yuv[i] = 120; yuv[W * H + i] = (40 + x * 3 + (y % 5) * 7) & 255; yuv[2 * W * H + i] = (30 + y * 4 + (x % 3) * 11) & 255;
  }
  const bg = { mode: 'canvas' as const, method: 'key' as const, key: { color: '#00b140', similarity: 0.1, smoothness: 0.08, spill: 0 } };
  const alpha = ff(['-f', 'rawvideo', '-pix_fmt', 'yuv444p', '-s', `${W}x${H}`, '-i', 'pipe:0', '-vf', keyFilters(bg).key, '-f', 'rawvideo', '-pix_fmt', 'gray', 'pipe:1'], yuv);
  const [, ku, kv] = back.keyYuv(bg.key.color);
  let worst = 0;
  for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) {
    const us: number[] = []; const vs: number[] = [];
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { us.push(yuv[W * H + (y + dy) * W + x + dx]); vs.push(yuv[2 * W * H + (y + dy) * W + x + dx]); }
    const a = back.keyAlpha(back.keyDistance(us, vs, [ku, kv]), 0.1, 0.08) * 255;
    worst = Math.max(worst, Math.abs(a - alpha[y * W + x]));
  }
  check(worst <= 1, 'chromakey: ffmpeg opacity equals keyDistance/keyAlpha (8-bit levels)', worst);
  const rgb = Buffer.alloc(W * H * 3);
  for (let i = 0; i < rgb.length; i++) rgb[i] = (i * 53 + (i % 7) * 31) & 255;
  const spill = keyFilters({ ...bg, key: { ...bg.key, spill: 0.7 } }).despill[1];
  const out = ff(['-f', 'rawvideo', '-pix_fmt', 'rgb24', '-s', `${W}x${H}`, '-i', 'pipe:0', '-vf', `format=gbrp,${spill},format=rgb24`, '-f', 'rawvideo', '-pix_fmt', 'rgb24', 'pipe:1'], rgb);
  let worstSpill = 0;
  for (let i = 0; i < W * H; i++) {
    const want = back.despill([rgb[i * 3] / 255, rgb[i * 3 + 1] / 255, rgb[i * 3 + 2] / 255], 0.7, 'green');
    for (let c = 0; c < 3; c++) worstSpill = Math.max(worstSpill, Math.abs(want[c] * 255 - out[i * 3 + c]));
  }
  check(worstSpill <= 1, 'despill: ffmpeg equals the shared maths (8-bit levels)', worstSpill);
}

function graph(): void {
  const source = { people: [{ id: P1, name: 'A', video: { trackId: 't1', url: '', format: 'mp4', duration: 100 } }] };
  const argsOf = (d: EditDoc) => chunkArgs(planChunks(planTimeline(d, source, '720p').segments)[0], { w: 1280, h: 720 }, (t) => `/in/${t}.mp4`, '/tmp/o.mp4');
  const plain = argsOf(doc({ clips: [{ id: 'c', start: 0, end: 2 }] })).join(' ');
  check(!/chromakey|alphamerge|scale2ref/.test(plain), 'an edit without a background draws exactly as before');
  const keyed = argsOf(doc({ clips: [{ id: 'c', start: 0, end: 2 }], people: { [P1]: { camera: { bg: { mode: 'color', color: '#ff0000', method: 'key' } } } } })).join(' ');
  check(/chromakey=color=0x[0-9A-F]{6}:similarity=0\.1:blend=0\.08:yuv=1/.test(keyed) && /despill=type=green/.test(keyed) && /alphamerge/.test(keyed) && /color=c=0xFF0000/.test(keyed), 'green screen: keyed, despilled, laid on the colour');
  const ai = argsOf(doc({ clips: [{ id: 'c', start: 0, end: 2 }], people: { [P1]: { camera: { bg: { mode: 'canvas' } } } } }));
  check(ai.filter((a) => a === '-i').length === 2 && ai.includes('missing-mask.mkv') && /scale2ref/.test(ai.join(' ')) && !/chromakey/.test(ai.join(' ')), 'AI: one more input (the mask file), stretched to the picture', ai.filter((a, i) => ai[i - 1] === '-i'));
}

/** A generated green-screen take: a warm oval (a head and body) and a moving bar (a hand) on uneven green, with green spill on their edge. */
function greenTake(dir: string): { file: string; inside: (x: number, y: number, f: number) => number } {
  const W = 1280; const H = 720; const F = 15;
  const inside = (x: number, y: number, f: number) => {
    const e = ((x - 640) / 220) ** 2 + ((y - 430) / 300) ** 2;
    const hand = x > 860 + f * 8 && x < 960 + f * 8 && y > 300 && y < 360;
    return e <= 1 || hand ? 1 : 0;
  };
  const buf = Buffer.alloc(W * H * 3 * F);
  for (let f = 0; f < F; f++) for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const o = ((f * H + y) * W + x) * 3;
    const shade = 0.85 + 0.15 * Math.sin(x / 150) * Math.cos(y / 120);
    if (inside(x, y, f)) {
      // Near the edge the person picks up green from the screen.
      const edge = inside(x - 6, y, f) && inside(x + 6, y, f) && inside(x, y - 6, f) && inside(x, y + 6, f) ? 0 : 1;
      buf[o] = 200; buf[o + 1] = 140 + edge * 60; buf[o + 2] = 110;
    } else { buf[o] = Math.round(10 * shade); buf[o + 1] = Math.round(177 * shade); buf[o + 2] = Math.round(64 * shade); }
  }
  const file = path.join(dir, 'green.mp4');
  ff(['-y', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-s', `${W}x${H}`, '-r', '30', '-i', 'pipe:0', '-vf', 'scale=out_color_matrix=bt709:out_range=tv:flags=accurate_rnd+full_chroma_int,format=yuv420p', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-colorspace', 'bt709', '-c:v', 'libx264', '-crf', '12', file], buf);
  return { file, inside };
}

function greenRender(): void {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cue-bg-'));
  try {
    const take = greenTake(dir);
    const source = { people: [{ id: P1, name: 'A', video: { trackId: 't1', url: '', format: 'mp4', duration: 0.5 } }] };
    const run = (spill: number) => {
      const d = doc({ clips: [{ id: 'c', start: 0, end: 0.5 }], people: { [P1]: { camera: { bg: { mode: 'color', color: '#404040', method: 'key', key: { color: '#0ab140', similarity: 0.1, smoothness: 0.08, spill } } } } } }, 0.5);
      const plan = planTimeline(d, source, '720p');
      const out = path.join(dir, `out${spill}.mp4`);
      const t0 = Date.now();
      execFileSync('ffmpeg', chunkArgs(planChunks(plan.segments)[0], plan.canvas, () => take.file, out), { stdio: 'pipe' });
      const sec = (Date.now() - t0) / 1000;
      return { rgb: ff(['-i', out, '-vf', 'scale=in_color_matrix=bt709:flags=accurate_rnd+full_chroma_int,format=rgb24', '-f', 'rawvideo', 'pipe:1']), sec, frames: plan.totalFrames };
    };
    const a = run(0.6);
    const raw = run(0);
    const W = 1280; const H = 720; const f = 7;
    const at = (b: Buffer, x: number, y: number) => { const o = ((f * H + y) * W + x) * 3; return [b[o], b[o + 1], b[o + 2]]; };
    let bgPx = 0; let green = 0; let personPx = 0; let personOk = 0; let edgeSpillA = 0; let edgeSpillRaw = 0; let edgeN = 0;
    const near = (x: number, y: number, r: number) => { const i = take.inside(x, y, f); for (const [dx, dy] of [[r, 0], [-r, 0], [0, r], [0, -r]]) if (take.inside(x + dx, y + dy, f) !== i) return true; return false; };
    for (let y = 2; y < H - 2; y += 2) for (let x = 2; x < W - 2; x += 2) {
      const p = at(a.rgb, x, y);
      if (!take.inside(x, y, f) && !near(x, y, 4)) { bgPx++; if (p[1] > p[0] + 20 && p[1] > p[2] + 20) green++; }
      if (take.inside(x, y, f) && !near(x, y, 8)) { personPx++; if (Math.abs(p[0] - 200) < 14 && Math.abs(p[1] - 140) < 14 && Math.abs(p[2] - 110) < 14) personOk++; }
      if (take.inside(x, y, f) && near(x, y, 4) && !near(x, y, 2)) { const q = at(raw.rgb, x, y); edgeSpillA += p[1] - (p[0] + p[2]) / 2; edgeSpillRaw += q[1] - (q[0] + q[2]) / 2; edgeN++; }
    }
    // Edge width: along the middle row, pixels between 10% and 90% of the way from the background to the person.
    const row = 430;
    let band = 0;
    for (let x = 300; x < 640; x++) { const v = (at(a.rgb, x, row)[0] - 64) / (200 - 64); if (v > 0.1 && v < 0.9) band++; }
    check(green / bgPx < 0.001, 'green screen: no green left in the background', { green, bgPx });
    check(personOk / personPx > 0.99, 'green screen: the person is untouched inside', { personOk, personPx });
    check(band <= 3, 'green screen: the edge is at most 3 px wide', band);
    check(edgeSpillA < edgeSpillRaw * 0.6, 'green screen: spill on the edge pulled down', { withSpill: edgeSpillA / edgeN, without: edgeSpillRaw / edgeN });
    note(`green screen 720p: ${(a.sec / (a.frames / 30) * 60).toFixed(0)} s per minute of video (whole chunk command), residual green ${(100 * green / bgPx).toFixed(3)}%, edge ${band} px, edge spill ${(edgeSpillRaw / edgeN).toFixed(1)} -> ${(edgeSpillA / edgeN).toFixed(1)} levels`);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

async function aiClip(): Promise<void> {
  const clip = process.env.BG_CLIP;
  if (!clip) { note('AI masks: skipped (set BG_CLIP to a short clip with a person)'); return; }
  const { BackgroundJob } = await import('../backgroundMasks');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cue-bgai-'));
  const ctl = new AbortController();
  const job = new BackgroundJob({ workDir: dir, signal: ctl.signal, inputFor: () => clip });
  try {
    const source = { people: [{ id: P1, name: 'A', video: { trackId: 't1', url: '', format: 'mp4', duration: 4 } }] };
    const res = process.env.BG_RES === '1080p' ? '1080p' : '720p';
    const plan = planTimeline(doc({ clips: [{ id: 'c', start: 0, end: 4 }], people: { [P1]: { camera: { bg: { mode: 'blur' } } } } }, 4), source, res);
    const chunk = planChunks(plan.segments)[0];
    await job.prepare(planChunks(planTimeline(doc({ clips: [{ id: 'c', start: 0, end: 0.2 }], people: { [P1]: { camera: { bg: { mode: 'blur' } } } } }, 4), source, '720p').segments)[0]);
    const t0 = Date.now();
    const made = await job.prepare(chunk);
    const maskSec = (Date.now() - t0) / 1000;
    const mask = made.chunk.pieces[0].tiles[0].bgFiles?.mask as string;
    const frames = ff(['-i', mask, '-f', 'rawvideo', '-pix_fmt', 'gray', 'pipe:1']).length / (256 * 256);
    check(frames === chunk.frames, 'AI: one mask per frame shown', { frames, planned: chunk.frames });
    const out = path.join(dir, 'ai.mp4');
    const t1 = Date.now();
    execFileSync('ffmpeg', chunkArgs(made.chunk, plan.canvas, () => clip, out), { stdio: 'pipe' });
    const drawSec = (Date.now() - t1) / 1000;
    const minutes = chunk.frames / 30 / 60;
    note(`AI masks (${res} export): ${(maskSec / minutes).toFixed(0)} s per minute of video to segment, ${(drawSec / minutes).toFixed(0)} s per minute to draw the chunk (blur)`);
    job.drop(made.files);
  } finally {
    await job.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

void (async () => {
  schema();
  await twins();
  keyMaths();
  graph();
  greenRender();
  await aiClip();
  process.stdout.write(`export-background: ${pass} passed, ${fail} failed\n`);
  process.exit(fail ? 1 : 0);
})();
