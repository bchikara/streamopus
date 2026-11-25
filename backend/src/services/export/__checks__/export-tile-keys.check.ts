// Keyframes on people's tiles (../../../utils/tileKeys.ts, twin of frontend/lib/edit/tileKeys.ts) and how the export
// lays a keyed tile on the canvas (../tileMotion.ts, from ../planChunks.ts).
//
//   run (from backend/):  npx tsx src/services/export/__checks__/export-tile-keys.check.ts
//
// Asserts: both twins give the same box at every sample; the schema keeps tile keyframes per kind, clamps them and
// drops neutral ones (an untouched edit keeps its docHash); the plan hands each tile its keyframes and a tile
// without them gets exactly the plain overlay; a punch-in and keyframes on one tile both apply. With ffmpeg: a white
// tile keyed to move, grow, fade and turn is drawn on a black canvas and, frame by frame, its centre, size and
// brightness are measured against the preview's box (tileBoxAt) for every easing.

import { spawnSync } from 'child_process';
import { docHashOf } from '../../../utils/docHash';
import { sanitizeEditDoc } from '../../../utils/editSchema';
import type { OverlayKey } from '../../../utils/keyframes';
import * as K from '../../../utils/tileKeys';
import { planTimeline } from '../planTimeline';
import { tileOverlay } from '../tileMotion';

type Twin = typeof K;
const FRONTEND = '../../../../../frontend/lib/edit/tileKeys';
const P1 = 'aaaaaaaaaaaaaaaaaaaaaaaa';

let pass = 0;
let fail = 0;
function check(cond: boolean, name: string, detail?: unknown): void {
  if (cond) pass++;
  else { fail++; process.stdout.write(`  FAIL ${name}${detail !== undefined ? ` — ${JSON.stringify(detail)}` : ''}\n`); }
}
const say = (s: string) => process.stdout.write(`  ${s}\n`);

const KEYS: OverlayKey[] = [
  { t: 0.2, x: -10, y: 0, s: 1, r: 0, o: 1, ease: 'inOut' },
  { t: 0.8, x: 15, y: 10, s: 1.5, r: 0, o: 0.5, ease: 'in' },
  { t: 1.2, x: 15, y: -5, s: 0.8, r: 0, o: 1, ease: 'out' },
  { t: 1.6, x: 0, y: 0, s: 1, r: 0, o: 1 },
];

async function twins(): Promise<void> {
  const F = (await import(FRONTEND)) as Twin;
  const rect = { x: 10, y: 20, w: 30, h: 25 };
  let worst = 0;
  for (let i = 0; i <= 200; i++) {
    const t = i / 100;
    const a = K.tileBoxAt(rect, KEYS, t);
    const b = F.tileBoxAt(rect, KEYS, t);
    worst = Math.max(worst, ...(['x', 'y', 'w', 'h', 'rotation', 'opacity'] as const).map((k) => Math.abs(a[k] - b[k])));
  }
  check(worst === 0, 'tile boxes equal in both copies', worst);
  const raw = { camera: [{ t: 3, x: 500, y: 0, s: 99, r: 0, o: 2, ease: 'bounce' }, { t: 1, x: 0, y: 0, s: 1, r: 0, o: 1 }], voice: [{ t: 0, x: 1, y: 1, s: 1, r: 0, o: 1 }] };
  check(JSON.stringify(K.cleanTileKeys(raw, 10)) === JSON.stringify(F.cleanTileKeys(raw, 10)), 'cleaning equal in both copies');
}

function schema(): void {
  const doc = (people: Record<string, unknown>, zooms: unknown[] = []) => { const r = sanitizeEditDoc({ clips: [{ id: 'c1', start: 0, end: 10 }], layouts: [{ id: 'l1', at: 0, kind: 'grid' }], people, zooms }, 10); if (!r.ok) throw new Error(r.message); return r.doc; };
  const d = doc({ [P1]: { tileKeys: { camera: [{ t: 30, x: 500, y: 0, s: 99, r: 0, o: 2, ease: 'bounce' }, { t: 1, x: 0, y: 0, s: 1, r: 0, o: 1, ease: 'in' }], voice: [{ t: 0, x: 1, y: 1, s: 1, r: 0, o: 1 }] } } });
  const cam = d.people[P1].tileKeys?.camera ?? [];
  check(cam.length === 2 && cam[0].t === 1 && cam[0].ease === 'in' && cam[1].t === 10 && cam[1].x === 100 && cam[1].s === 10 && cam[1].o === 1 && !cam[1].ease, 'keys sorted, held to the axis and the limits, bad easing dropped', cam);
  check(!('voice' in (d.people[P1].tileKeys ?? {})), 'only camera and screen tiles keep keyframes');
  check(docHashOf(doc({ [P1]: { tileKeys: { screen: [] } } })) === docHashOf(doc({ [P1]: {} })), 'no keyframes: the same docHash as without');
  const source = { people: [{ id: P1, name: 'A', video: { trackId: 'v1' }, audio: { trackId: 'a1' } }] } as unknown as Parameters<typeof planTimeline>[1];
  const keyed = planTimeline(doc({ [P1]: { tileKeys: { camera: KEYS } } }, [{ id: 'z', start: 0.5, end: 1, scale: 1.5, person: P1 }]), source, '720p');
  const tile = keyed.segments.find((s) => s.tiles[0]?.punch)?.tiles[0];
  check(Boolean(tile?.keys?.length === 4 && tile.punch), 'a tile carries its keyframes and its punch-in together (both apply)', tile);
  const plain = planTimeline(doc({}), source, '720p').segments[0].tiles[0];
  const s = tileOverlay(plain, 'b', 't', 'n', { w: 1280, h: 720 }, 0, 1, 30, 'k');
  check(s.length === 1 && s[0] === `[b][t]overlay=x=${plain.x}:y=${plain.y}:eof_action=repeat[n]`, 'a tile without keyframes: the plain overlay', s);
}

const W = 320;
const H = 180;
const FRAMES = 60;
const TILE = { kind: 'camera', x: 128, y: 72, w: 64, h: 36 };

function render(keys: OverlayKey[], srcStart: number, rate: number): Buffer {
  const graph = [
    `color=c=black:s=${W}x${H}:r=30,trim=end_frame=${FRAMES},format=yuv420p[b]`,
    `color=c=white:s=${TILE.w}x${TILE.h}:r=30,trim=end_frame=${FRAMES},format=yuv420p[t]`,
    ...tileOverlay({ ...TILE, keys }, 'b', 't', 'o', { w: W, h: H }, srcStart, rate, FRAMES, 'k'),
  ].join(';');
  const r = spawnSync('ffmpeg', ['-v', 'error', '-filter_complex', graph, '-map', '[o]', '-f', 'rawvideo', '-pix_fmt', 'gray', 'pipe:1'], { maxBuffer: 1 << 26 });
  if (r.status !== 0) throw new Error(String(r.stderr));
  return r.stdout;
}

/** The lit pixels of one frame: their bounding box, count and the level in the middle of the box. */
function measure(f: Buffer): { cx: number; cy: number; w: number; h: number; area: number; mid: number } {
  let x0 = W; let y0 = H; let x1 = -1; let y1 = -1; let area = 0;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (f[y * W + x] > 60) { area++; x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
  const cx = (x0 + x1 + 1) / 2; const cy = (y0 + y1 + 1) / 2;
  return { cx, cy, w: x1 - x0 + 1, h: y1 - y0 + 1, area, mid: f[Math.round(cy) * W + Math.round(cx)] };
}

function onFfmpeg(): void {
  const rect = { x: (TILE.x / W) * 100, y: (TILE.y / H) * 100, w: (TILE.w / W) * 100, h: (TILE.h / H) * 100 };
  for (const [name, start, rate] of [['plain', 0, 1], ['at 2x speed', 0, 2], ['reversed', 1.8, -1]] as const) {
    const out = render(KEYS, start, rate);
    let pos = 0; let size = 0; let light = 0;
    for (let n = 0; n < FRAMES; n++) {
      const m = measure(out.subarray(n * W * H, (n + 1) * W * H));
      const b = K.tileBoxAt(rect, KEYS, start + (rate * n) / 30);
      pos = Math.max(pos, Math.abs(m.cx - ((b.x + b.w / 2) / 100) * W), Math.abs(m.cy - ((b.y + b.h / 2) / 100) * H));
      size = Math.max(size, Math.abs(m.w - (b.w / 100) * W), Math.abs(m.h - (b.h / 100) * H));
      // White over black, read back as full-range grey.
      light = Math.max(light, Math.abs(m.mid - 255 * b.opacity));
    }
    check(pos <= 1.5 && size <= 3 && light <= 4, `keyed tile = preview box, ${name}`, { pos, size, light });
    say(`${name.padEnd(11)} export vs preview: centre within ${pos.toFixed(1)} px, size within ${size.toFixed(1)} px, opacity within ${light.toFixed(1)} levels`);
  }
  const turned = render([{ t: 0, x: 0, y: 0, s: 1, r: 0, o: 1 }, { t: 2, x: 0, y: 0, s: 1, r: 90, o: 1 }], 0, 1);
  const end = measure(turned.subarray((FRAMES - 1) * W * H));
  const want = 90 * (59 / 30) / 2;
  const area = end.area / (TILE.w * TILE.h);
  check(Math.abs(area - 1) < 0.08 && end.w > TILE.w * Math.cos((want * Math.PI) / 180) && Math.abs(end.cx - (TILE.x + TILE.w / 2)) <= 1.5, 'a turning tile keeps its size and centre', { area, end });
  say(`turning tile: area kept within ${(Math.abs(area - 1) * 100).toFixed(1)}%, centre within ${Math.abs(end.cx - (TILE.x + TILE.w / 2)).toFixed(1)} px`);
}

async function main(): Promise<void> {
  await twins();
  schema();
  onFfmpeg();
  process.stdout.write(`${pass} passed, ${fail} failed\n`);
  process.exit(fail ? 1 : 0);
}
void main();
