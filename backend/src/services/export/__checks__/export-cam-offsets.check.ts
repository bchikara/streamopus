// Camera sync offsets (utils/camOffsets.ts) through the export: the stored field (held, rounded, zeros
// dropped, absent hashes as before), the planner's tiles (a camera's offset, never a screen's), the read
// position of each tile (planChunks.ts layerRead / shiftedLayer) and a real render.
//
//   run (from backend/):  npx tsx src/services/export/__checks__/export-cam-offsets.check.ts
//   needs: ffmpeg
//
// One camera file: red for 1 s, then blue for 2 s. Moved 0.5 s later, the 3 s edit shows black until the
// file starts (frames 0-14), red to 1.5 s, then blue; moved 0.5 s earlier, red to 0.5 s, then blue.

import { execFileSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { docHashOf } from '../../../utils/docHash';
import { defaultEditDoc, sanitizeEditDoc, type EditDoc } from '../../../utils/editSchema';
import { layerRead, planChunks, shiftedLayer } from '../planChunks';
import { FPS, planTimeline, type PlanSource } from '../planTimeline';
import { joinVideo, renderChunks } from '../renderVideo';

let pass = 0;
let fail = 0;
function check(cond: boolean, name: string, detail?: unknown): void {
  if (cond) { pass++; process.stdout.write(`  ok   ${name}\n`); } else { fail++; process.stdout.write(`  FAIL ${name}${detail !== undefined ? ` — ${JSON.stringify(detail)}` : ''}\n`); }
}

const TAKE = 3;
const ANN = 'a'.repeat(24);
const CAM = '1'.repeat(24);
const SCREEN = '2'.repeat(24);
const media = (trackId: string) => ({ trackId, url: '', format: 'video/mp4', duration: TAKE, width: 64, height: 36 });
const SRC: PlanSource[] = [{ key: 'main', at: 0, title: '', people: [{ id: ANN, name: 'Ann', video: media(CAM), screen: media(SCREEN) }] }];

function docOf(input: Record<string, unknown>): EditDoc {
  const r = sanitizeEditDoc({ clips: [{ id: 'a', start: 0, end: TAKE }], layouts: [{ at: 0, kind: 'grid' }], ...input }, TAKE);
  if (!r.ok) throw new Error(r.message);
  return r.doc;
}

function schema(): void {
  const plain = defaultEditDoc(TAKE);
  if (!plain.ok) throw new Error('no default');
  check(!('camOffsets' in plain.doc), 'an edit without offsets stores no camOffsets key');
  const zero = sanitizeEditDoc({ ...plain.doc, camOffsets: { [CAM]: 0 } }, TAKE);
  check(zero.ok && !('camOffsets' in zero.doc) && docHashOf(zero.doc) === docHashOf(plain.doc), 'a zero offset is dropped: the edit hashes as before');
  const d = docOf({ camOffsets: { [CAM.toUpperCase()]: 0.12345, nope: 1, [SCREEN]: 9999, ['3'.repeat(24)]: 'x' } });
  check(JSON.stringify(d.camOffsets) === JSON.stringify({ [CAM]: 0.123, [SCREEN]: 600 }), 'offsets: track ids only, to the millisecond, held to 600 s', d.camOffsets);
}

function planner(): void {
  const plan = planTimeline(docOf({ camOffsets: { [CAM]: 0.5, [SCREEN]: 1 } }), SRC, '720p');
  const tiles = plan.segments[0].tiles;
  check(tiles.find((t) => t.trackId === CAM)?.shift === 0.5, 'the camera tile carries its offset');
  check(tiles.find((t) => t.trackId === SCREEN)?.shift === undefined, 'a shared screen never moves');
  const none = planTimeline(docOf({}), SRC, '720p');
  check(none.segments[0].tiles.every((t) => t.shift === undefined), 'no offsets: tiles as before');
  const layer = { frames: 60, srcStart: 2, offset: 0, tiles };
  const cam = tiles.find((t) => t.trackId === CAM);
  const later = cam ? layerRead(shiftedLayer(layer, cam)) : null;
  const plainRead = layerRead(layer);
  check(later !== null && Math.abs(plainRead.seek - later.seek - 0.5) < 1e-6, 'a camera moved 0.5 s later reads its file 0.5 s earlier', { plainRead, later });
  const early = layerRead({ frames: 30, srcStart: 0.2, offset: 0.5, tiles: [] });
  check(early.seek === 0 && /tpad=start=9:color=black/.test(early.chain), 'before its file starts the tile is black (9 frames here)', early);
}

function colours(file: string): string {
  const raw = execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-i', file, '-vf', 'scale=16:9', '-f', 'rawvideo', '-pix_fmt', 'rgb24', 'pipe:1'], { maxBuffer: 64 * 1024 * 1024 });
  const n = 16 * 9 * 3;
  let out = '';
  for (let f = 0; f < raw.length / n; f++) {
    let r = 0; let b = 0;
    for (let i = f * n; i < (f + 1) * n; i += 3) { r += raw[i]; b += raw[i + 2]; }
    r /= 16 * 9; b /= 16 * 9;
    out += b > 150 && r < 80 ? 'B' : r > 150 && b < 80 ? 'R' : r < 40 && b < 40 ? 'K' : '?';
  }
  return out;
}

async function renderWith(dir: string, file: string, offset: number, name: string): Promise<string> {
  const ctx = { signal: new AbortController().signal, workDir: dir };
  const src: PlanSource[] = [{ key: 'main', at: 0, title: '', people: [{ id: ANN, name: 'Ann', video: media(CAM) }] }];
  const plan = planTimeline(docOf({ layouts: [{ at: 0, kind: 'solo', focus: ANN }], camOffsets: { [CAM]: offset } }), src, '720p');
  const parts = await renderChunks({ name, chunks: planChunks(plan.segments), canvas: plan.canvas, inputFor: () => file, concurrency: 1 }, ctx);
  const out = path.join(dir, `${name}.mp4`);
  await joinVideo(parts, null, out, ctx);
  return colours(out);
}

async function render(): Promise<void> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'export-cam-offsets-'));
  try {
    const file = path.join(dir, 'cam.mp4');
    execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', `color=red:s=64x36:r=${FPS}:d=1`, '-f', 'lavfi', '-i', `color=blue:s=64x36:r=${FPS}:d=2`,
      '-filter_complex', '[0:v][1:v]concat=n=2:v=1:a=0', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', file]);
    const later = await renderWith(dir, file, 0.5, 'later');
    const want = `${'K'.repeat(15)}${'R'.repeat(30)}${'B'.repeat(45)}`;
    check(later === want, 'moved 0.5 s later: black, then red from frame 15, blue from frame 45', later);
    const earlier = await renderWith(dir, file, -0.5, 'earlier');
    check(earlier === `${'R'.repeat(15)}${'B'.repeat(75)}`, 'moved 0.5 s earlier: blue from frame 15', earlier);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

async function main(): Promise<void> {
  schema();
  planner();
  await render();
  process.stdout.write(`\n${pass} passed, ${fail} failed\n`);
  process.exit(fail ? 1 : 0);
}
void main();
