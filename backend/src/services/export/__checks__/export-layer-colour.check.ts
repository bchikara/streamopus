// The colour of an export's added layers (overlays, B-roll, images on the layer page): the export must show them as
// the editor's preview does, within 3 levels per channel.
//
//   run (from backend/):  npx tsx src/services/export/__checks__/export-layer-colour.check.ts
//   needs: ffmpeg, the export browser (Playwright's Chromium headless shell, EXPORT_WORKER.md).
//
// Real path: the export's own browser (overlayBrowser.ts, its launch flags) draws a known warm square as a CSS
// fill, a canvas fill and an image; the export's own capture (layerPage.ts capturePng) takes it; the chunk command
// (planChunks.ts chunkArgs) lays it over a camera; the file is read back the way a player reads it (its own matrix,
// BT.709 when it names none).
//
// Before the fix (2026-12-12): an untagged camera made ffmpeg take the people as BT.601, so the layer, converted
// from RGB with BT.601 and read as BT.709, came out 207,144,108 for 202,140,110 (e2e: 212,148,106). After: 202,141,111.
// The camera's own numbers do not move: the same as its file, untagged, BT.709 or BT.601, plain or in a dissolve.

import { spawnSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { sanitizeEditDoc, type EditDoc } from '../../../utils/editSchema';
import { capturePng } from '../layerPage';
import { OverlayBrowser } from '../overlayBrowser';
import { chunkArgs, planChunks } from '../planChunks';
import { planTimeline } from '../planTimeline';

let pass = 0;
let fail = 0;
function check(cond: boolean, name: string, detail?: unknown): void {
  if (cond) pass++;
  else { fail++; process.stdout.write(`  FAIL ${name}${detail !== undefined ? ` — ${JSON.stringify(detail)}` : ''}\n`); }
}

type Rgb = [number, number, number];
const WARM: Rgb = [202, 140, 110];
const CAMERA = '0xC88C6E';
const TOL = 3;
const P1 = 'aaaaaaaaaaaaaaaaaaaaaaaa';
const near = (a: number[], b: number[], tol: number) => a.every((v, i) => Math.abs(v - b[i]) <= tol);
const css = `rgb(${WARM.join(',')})`;

function ff(args: string[]): Buffer {
  const r = spawnSync('ffmpeg', ['-v', 'error', ...args], { maxBuffer: 1 << 28 });
  if (r.status !== 0) throw new Error(r.stderr.toString());
  return r.stdout;
}

/** The mean of an 8x8 patch at (x, y) as RGB, decoded with the file's own matrix (BT.709 when it names none). */
function readAt(file: string, x: number, y: number, frame = 0): Rgb {
  const probe = spawnSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=color_space', '-of', 'csv=p=0', file]).stdout.toString().trim();
  const matrix = probe === 'smpte170m' || probe === 'bt470bg' ? 'smpte170m' : 'bt709';
  const out = ff(['-i', file, '-vf', `select=eq(n\\,${frame}),crop=8:8:${x}:${y},scale=1:1:in_color_matrix=${matrix}:out_range=pc:flags=area+accurate_rnd+full_chroma_int,format=rgb24`, '-frames:v', '1', '-f', 'rawvideo', '-']);
  return [out[0], out[1], out[2]];
}

/** The square drawn three ways (CSS fill, canvas, image) on a page of the export's own browser, captured as the export does. */
async function drawLayer(dir: string): Promise<string> {
  const img = ff(['-f', 'lavfi', '-i', `color=c=0x${WARM.map((v) => v.toString(16).padStart(2, '0')).join('')}:s=120x120,format=rgba`, '-frames:v', '1', '-c:v', 'png', '-f', 'image2pipe', '-']).toString('base64');
  const browser = await OverlayBrowser.open(dir, new AbortController().signal);
  try {
    const page = await browser.context.newPage();
    await page.setViewportSize({ width: 360, height: 120 });
    const cdp = await browser.context.newCDPSession(page);
    await cdp.send('Emulation.setDefaultBackgroundColorOverride', { color: { r: 0, g: 0, b: 0, a: 0 } });
    await page.setContent(`<body style="margin:0;background:transparent;display:flex"><div style="width:120px;height:120px;background:${css}"></div>`
      + `<canvas id="c" width="120" height="120"></canvas><img id="i" width="120" height="120" src="data:image/png;base64,${img}">`
      + `<script>const g = document.getElementById('c').getContext('2d'); g.fillStyle = '${css}'; g.fillRect(0, 0, 120, 120);</script></body>`);
    await page.waitForFunction(() => (globalThis as unknown as { document: { getElementById: (id: string) => { complete: boolean } } }).document.getElementById('i').complete);
    const png = await capturePng(cdp, { x: 0, y: 0, w: 360, h: 120 });
    const file = path.join(dir, 'layer.png');
    fs.writeFileSync(file, png);
    for (const [name, x] of [['CSS fill', 60], ['canvas', 180], ['image', 300]] as const) {
      const got = [...ff(['-i', file, '-vf', `crop=1:1:${x}:60,format=rgba`, '-f', 'rawvideo', '-'])];
      check(near(got.slice(0, 3), WARM, 1) && got[3] === 255, `browser capture: the ${name} is the colour asked for`, got);
    }
    return file;
  } finally {
    await browser.close();
  }
}

function doc(input: Record<string, unknown>): EditDoc {
  const r = sanitizeEditDoc({ layouts: [{ id: 'l1', at: 0, kind: 'solo' }], ...input }, 4);
  if (!r.ok) throw new Error(r.message);
  return r.doc;
}

/** Renders the first chunk of `d` over `camera` with the drawn layer at (100, 100); returns the file. */
function render(d: EditDoc, camera: string, layer: string, out: string): string {
  const list = path.join(path.dirname(out), `${path.basename(out)}.txt`);
  fs.writeFileSync(list, `ffconcat version 1.0\nfile '${layer}'\noption framerate 30\nduration 2\nfile '${layer}'\noption framerate 30\n`);
  const source = { people: [{ id: P1, name: 'A', video: { trackId: 't1', url: '', format: 'mp4', duration: 4 } }] };
  const plan = planTimeline(d, source, '720p');
  spawnSync('ffmpeg', chunkArgs(planChunks(plan.segments)[0], plan.canvas, () => camera, out, undefined, { list, x: 100, y: 100 }), { stdio: 'pipe' });
  return out;
}

const TAGS: Record<string, string[]> = {
  untagged: [],
  'BT.709': ['-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-color_range', 'tv'],
  'BT.601': ['-colorspace', 'smpte170m', '-color_primaries', 'smpte170m', '-color_trc', 'smpte170m', '-color_range', 'tv'],
};

function composite(dir: string, layer: string): void {
  const plain = doc({ clips: [{ id: 'a', start: 0, end: 1 }] });
  const dissolve = doc({ clips: [{ id: 'a', start: 0, end: 1 }, { id: 'b', start: 2, end: 3 }], transitions: [{ clip: 'b', kind: 'dissolve', dur: 0.5 }] });
  for (const [name, tags] of Object.entries(TAGS)) {
    const camera = path.join(dir, `cam-${name}.mp4`);
    ff(['-y', '-f', 'lavfi', '-i', `color=c=${CAMERA}:s=1280x720:r=30`, '-t', '4', '-c:v', 'libx264', '-crf', '12', '-pix_fmt', 'yuv420p', ...tags, camera]);
    const own = readAt(camera, 900, 500);
    const out = render(plain, camera, layer, path.join(dir, `out-${name}.mp4`));
    process.stdout.write(`  ${name.padEnd(8)} css ${readAt(out, 156, 156)} canvas ${readAt(out, 276, 156)} image ${readAt(out, 396, 156)} camera ${readAt(out, 900, 500)} (file ${own})\n`);
    for (const [what, x] of [['CSS fill', 156], ['canvas', 276], ['image', 396]] as const) {
      check(near(readAt(out, x, 156), WARM, TOL), `${name} camera: the layer's ${what} within ${TOL} of the preview`, readAt(out, x, 156));
    }
    check(near(readAt(out, 900, 500), own, 1), `${name} camera: the camera keeps its own colour`, { export: readAt(out, 900, 500), file: own });
    // The dissolve's chunk: both sides are the same camera, so its picture is the camera's on every frame of it,
    // within the RGB round trip of the blend (planChunks.ts transitionGraph: 2-3 levels before and after the fix).
    const mixed = render(dissolve, camera, layer, path.join(dir, `dis-${name}.mp4`));
    check(near(readAt(mixed, 900, 500, 24), own, TOL), `${name} camera: a dissolve keeps the camera's colour`, { export: readAt(mixed, 900, 500, 24), file: own });
  }
}

async function main(): Promise<void> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cue-layer-colour-'));
  try {
    const layer = await drawLayer(dir);
    composite(dir, layer);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
  process.stdout.write(`export-layer-colour: ${pass} passed, ${fail} failed\n`);
  if (fail) process.exit(1);
}

void main();
