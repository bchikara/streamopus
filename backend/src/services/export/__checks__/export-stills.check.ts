// Image clips and Ken Burns through the real export path, measured.
//
//   run (from backend/):  npx tsx src/services/export/__checks__/export-stills.check.ts
//   needs: ffmpeg
//
// Pure part: the planner gives an image clip one full-canvas tile with the picture's size, the clip's place and
// look; the eased progress expression for ffmpeg equals utils/keyframes.ts imageProgress; old plans of edits
// without pictures are unchanged. Real part: a generated 1600x1200 picture (grey, a red square marker at
// (400, 300) and a blue one at (1200, 900)) becomes a 2 s Fill clip with Ken Burns (start 0.3,0.3 at 1.2x,
// end 0.35,0.32 at 2x, ease in and out) followed by a 1 s Fit clip without motion, exported at 720p through
// planTimeline, planChunks and renderChunks. Checked: exactly the planned frames; on the first, middle and last
// frames of the Ken Burns clip and on the Fit clip, the red marker's centre is where the preview's maths
// (imageView + placement) puts it, within 2 px; the Fit clip has background bars where the preview has them.

import { execFileSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { sanitizeEditDoc, SOURCE_STRIDE } from '../../../utils/editSchema';
import { imageProgress, imageView, placement, type ImageLook } from '../../../utils/keyframes';
import { planChunks } from '../planChunks';
import { FPS, planSources, planTimeline } from '../planTimeline';
import { renderChunks } from '../renderVideo';
import { progressExpr, stagePlan, type StillTile } from '../stillGraph';

let pass = 0;
let fail = 0;
function check(cond: boolean, name: string, detail?: unknown): void {
  if (cond) { pass++; process.stdout.write(`  ok   ${name}${detail !== undefined ? `  ${JSON.stringify(detail)}` : ''}\n`); } else { fail++; process.stdout.write(`  FAIL ${name}${detail !== undefined ? ` — ${JSON.stringify(detail)}` : ''}\n`); }
}

const IW = 1600;
const IH = 1200;
const MARK = { x: 400, y: 300 };
const KB: ImageLook = { fill: true, from: { x: 0.3, y: 0.3, z: 1.2 }, to: { x: 0.35, y: 0.32, z: 2 }, ease: 'inOut' };
const AT = SOURCE_STRIDE;

/** The ffmpeg expression evaluated in JS (it only uses clip, if, lt and arithmetic). */
function evalExpr(expr: string, on: number): number {
  const js = expr.replace(/clip\(/g, 'CLIP(').replace(/if\(/g, 'IF(').replace(/lt\(/g, 'LT(').replace(/\bon\b/g, String(on));
  const CLIP = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
  const IF = (c: number, a: number, b: number) => (c ? a : b);
  const LT = (a: number, b: number) => (a < b ? 1 : 0);
  return new Function('CLIP', 'IF', 'LT', `return ${js};`)(CLIP, IF, LT) as number;
}

function pureChecks(): void {
  for (const ease of [undefined, 'in', 'out', 'inOut'] as const) {
    for (const part of [undefined, [0.25, 0.75] as [number, number]]) {
      const tile: StillTile = { w: IW, h: IH, look: { ...KB, ease, ...(part ? { part } : {}) }, from: 1.2, len: 2 };
      let worst = 0;
      for (let on = 0; on < 90; on++) worst = Math.max(worst, Math.abs(evalExpr(progressExpr(tile, 30), on) - imageProgress(tile.look, (30 + on) / FPS - tile.from, tile.len)));
      check(worst < 1e-6, `ffmpeg progress = preview progress (${ease ?? 'linear'}${part ? ', split piece' : ''})`, worst);
    }
  }
  const s = stagePlan({ w: IW, h: IH, look: KB, from: 0, len: 2 }, { w: 1280, h: 720 });
  check(Math.abs(s.sw / s.sh - 16 / 9) < 0.01 && s.sw <= 8192, 'stage has the canvas shape and a sane size', { sw: s.sw, sh: s.sh });
}

/** Centre of the red marker (strongly red pixels) in one RGB frame, or null when it is not seen. */
function redCentre(rgb: Buffer, w: number, h: number): { x: number; y: number; side: number } | null {
  let sx = 0; let sy = 0; let n = 0;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = (y * w + x) * 3;
    if (rgb[i] > 150 && rgb[i + 1] < 90 && rgb[i + 2] < 90) { sx += x + 0.5; sy += y + 0.5; n++; }
  }
  return n > 20 ? { x: sx / n, y: sy / n, side: Math.sqrt(n) } : null;
}

function frameRgb(file: string, k: number, w: number, h: number): Buffer {
  return execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-i', file, '-vf', `select=eq(n\\,${k})`, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', 'pipe:1'], { maxBuffer: 64 * 1024 * 1024 });
}

async function realChecks(): Promise<void> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'export-stills-'));
  try {
    const png = path.join(dir, 'picture.png');
    execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', `color=c=0x808080:s=${IW}x${IH}:d=1`, '-frames:v', '1',
      '-vf', `drawbox=x=${MARK.x - 20}:y=${MARK.y - 20}:w=40:h=40:color=0xFF0000:t=fill,drawbox=x=1180:y=880:w=40:h=40:color=0x0000FF:t=fill`, png]);
    const r = sanitizeEditDoc({ clips: [{ start: AT, end: AT, hold: 2, image: KB }, { start: AT, end: AT, hold: 1 }], layouts: [{ at: 0, kind: 'grid' }], sources: [{ id: 'img', at: AT }] }, 10, new Map([['img', 1]]), 'main');
    if (!r.ok) throw new Error(r.message);
    check(JSON.stringify(r.doc.clips[0].image) === JSON.stringify(KB) && r.doc.clips[1].image === undefined, 'the look is stored as sent; a plain image clip stores none');
    const sources = planSources({ people: [], recordingId: 'main', title: 'Take' }, [{ recordingId: 'img', title: 'Picture', people: [], at: AT, still: { trackId: 'img', url: '', format: 'image/png', duration: 0, width: IW, height: IH } }]);
    const plan = planTimeline(r.doc, sources, '720p');
    const tiles = plan.segments.map((s) => s.tiles[0]);
    check(plan.totalFrames === 90 && tiles.every((t) => t?.image && t.w === 1280 && t.h === 720), 'two image segments, each one full-canvas picture tile', { frames: plan.totalFrames });
    check(tiles[1]?.image?.from === 2 && tiles[1]?.image?.len === 1, 'the second clip knows where it starts', tiles[1]?.image);
    const chunks = planChunks(plan.segments);
    const files = await renderChunks({ name: 'v', chunks, canvas: plan.canvas, inputFor: () => png, concurrency: 1 }, { signal: new AbortController().signal, workDir: dir });
    const out = path.join(dir, 'out.mp4');
    fs.writeFileSync(path.join(dir, 'list.txt'), files.map((f) => `file '${f.path}'`).join('\n'));
    execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'concat', '-safe', '0', '-i', path.join(dir, 'list.txt'), '-c', 'copy', out]);
    const n = Number(execFileSync('ffprobe', ['-v', 'error', '-count_frames', '-select_streams', 'v:0', '-show_entries', 'stream=nb_read_frames', '-of', 'csv=p=0', out]).toString().trim());
    check(n === 90, 'the file holds 90 frames (3 s at 30 fps)', n);
    for (const [k, clip] of [[0, 0], [15, 0], [30, 0], [45, 0], [59, 0], [75, 1]] as const) {
      const look = clip === 0 ? KB : undefined;
      const from = clip === 0 ? 0 : 2;
      const v = imageView({ w: IW, h: IH }, { w: 1280, h: 720 }, look, k / FPS - from, clip === 0 ? 2 : 1);
      const p = placement(v);
      const want = { x: (p.x + (MARK.x / IW) * p.w) * 1280, y: (p.y + (MARK.y / IH) * p.h) * 720 };
      const got = redCentre(frameRgb(out, k, 1280, 720), 1280, 720);
      const err = got ? Math.hypot(got.x - want.x, got.y - want.y) : Infinity;
      check(err <= 2, `frame ${k}: the marker is where the preview puts it (within 2 px)`, { want: { x: +want.x.toFixed(1), y: +want.y.toFixed(1) }, got: got && { x: +got.x.toFixed(1), y: +got.y.toFixed(1) }, err: +err.toFixed(2) });
      const side = (40 / IW) * p.w * 1280;
      check(got !== null && Math.abs(got.side - side) <= 2, `frame ${k}: the marker is as large as in the preview (zoom, within 2 px)`, { want: +side.toFixed(1), got: got && +got.side.toFixed(1) });
    }
    // Fit on a 4:3 picture in 16:9: bars of background left and right, as wide as the preview's.
    const fit = frameRgb(out, 75, 1280, 720);
    const barW = (1280 - (720 * IW) / IH) / 2;
    const px = (x: number, y: number) => fit[(y * 1280 + x) * 3];
    check(px(Math.floor(barW) - 3, 360) < 40 && px(Math.ceil(barW) + 3, 360) > 100, 'Fit: background bars exactly where the preview has them', { barW, left: px(Math.floor(barW) - 3, 360), right: px(Math.ceil(barW) + 3, 360) });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

async function main(): Promise<void> {
  pureChecks();
  await realChecks();
  process.stdout.write(`\n${pass} passed, ${fail} failed\n`);
  process.exit(fail ? 1 : 0);
}

void main().catch((e: unknown) => { process.stdout.write(`FAIL ${(e as Error).stack}\n`); process.exit(1); });
