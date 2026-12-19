// Standalone check for Ken Burns on image clips and keyframes on added sources (utils/keyframes.ts) and how
// they are stored (utils/editSchema.ts) and planned (services/export/planOverlays.ts).
//
//   run (from backend/):  npx tsx src/utils/__checks__/keyframes.check.ts
//
// Asserts: the editor's twin (frontend/lib/edit/keyframes.ts) gives the same numbers as this one on thousands
// of samples (easing, Fit/Fill views, Ken Burns views, keyframe interpolation, moving); bad values are dropped or
// clamped; an edit without images or keyframes stores and hashes exactly as before; the planner draws the frames
// where keyframes move one by one with their clock and holds the rest, and its moving rule agrees with the
// editor's keyed box on every frame; the painted area covers every place a keyframed layer passes through.

import { docHashOf } from '../docHash';
import { sanitizeEditDoc, type EditDoc } from '../editSchema';
import * as B from '../keyframes';
import { overlayTracks, paintedRect, planStretches, clockAt, keyedLayers, layerBounds } from '../../services/export/planOverlays';
import { FPS, frameCuts } from '../../services/export/planTimeline';

/** The editor's twin, loaded by path so the backend build does not include frontend files. */
const FRONTEND = '../../../../frontend/lib/edit/keyframes';

let pass = 0;
let fail = 0;
function check(cond: boolean, name: string, detail?: unknown): void {
  if (cond) pass++;
  else { fail++; process.stdout.write(`  FAIL ${name}${detail !== undefined ? ` — ${JSON.stringify(detail)}` : ''}\n`); }
}
function doc(input: unknown, duration = 100, known = new Map<string, number>()): EditDoc {
  const r = sanitizeEditDoc(input, duration, known, 'main');
  if (!r.ok) throw new Error(r.message);
  return r.doc;
}
const layer = (at: Record<string, unknown> = {}) => ({ type: 'image', x: 10, y: 20, w: 30, h: 15, rotation: 0, opacity: 1, visible: true, props: { src: 'https://a.b/c.png' }, ...at });

/** A small seeded random, so a failure can be reproduced. */
function rng(seed: number): () => number { let s = seed; return () => { s = (s * 1664525 + 1013904223) % 4294967296; return s / 4294967296; }; }

async function twins(): Promise<void> {
  const F = (await import(FRONTEND)) as typeof B;
  const r = rng(7);
  let worst = 0;
  const diff = (a: number, b: number) => { worst = Math.max(worst, Math.abs(a - b)); };
  const sizes = [{ w: 1600, h: 1200 }, { w: 4032, h: 3024 }, { w: 1080, h: 1920 }, { w: 3000, h: 600 }, { w: 500, h: 500 }];
  const canvases = [{ w: 1920, h: 1080 }, { w: 1080, h: 1920 }, { w: 1080, h: 1080 }];
  for (let i = 0; i < 3000; i++) {
    const p = r() * 1.4 - 0.2;
    for (const e of [undefined, ...B.EASES]) diff(F.eased(e, p), B.eased(e, p));
    const img = sizes[i % sizes.length];
    const canvas = canvases[i % canvases.length];
    const frame = () => ({ x: r(), y: r(), z: 1 + r() * 5 });
    const look: B.ImageLook = { fill: r() > 0.5, from: frame(), ...(r() > 0.3 ? { to: frame(), ease: B.EASES[i % 4] } : {}), ...(r() > 0.7 ? { part: [0.2, 0.9] as [number, number] } : {}) };
    const len = 0.5 + r() * 10;
    const off = r() * len * 1.2 - 0.1;
    const a = B.imageView(img, canvas, look, off, len);
    const b = F.imageView(img, canvas, look, off, len);
    diff(a.x, b.x); diff(a.y, b.y); diff(a.w, b.w); diff(a.h, b.h);
    const pa = B.placement(a); const pb = F.placement(b);
    diff(pa.x, pb.x); diff(pa.w, pb.w);
    diff(B.imageProgress(look, off, len), F.imageProgress(look, off, len));
    const keys: B.OverlayKey[] = Array.from({ length: 1 + (i % 5) }, (_, k) => ({ t: k * (0.2 + r() * 2), x: r() * 100, y: r() * 100, s: 0.2 + r() * 3, r: r() * 360 - 180, o: r(), ...(r() > 0.5 ? { ease: B.EASES[k % 4] } : {}) }));
    const clock = r() * 10 - 1;
    const box = { x: r() * 80, y: r() * 80, w: 5 + r() * 50, h: 5 + r() * 50, rotation: 0, opacity: 1 };
    const ka = B.keyedBox(box, keys, clock); const kb = F.keyedBox(box, keys, clock);
    diff(ka.x, kb.x); diff(ka.y, kb.y); diff(ka.w, kb.w); diff(ka.h, kb.h); diff(ka.rotation, kb.rotation); diff(ka.opacity, kb.opacity);
    check(B.keysMoving(keys, clock) === F.keysMoving(keys, clock), 'twins: moving agrees', { i });
  }
  check(worst < 1e-12, 'twins: frontend and backend give the same numbers on 3000 samples', worst);
}

function maths(): void {
  check(B.eased('in', 0.5) === 0.25 && B.eased('out', 0.5) === 0.75 && B.eased('inOut', 0.25) === 0.125 && B.eased(undefined, 0.3) === 0.3, 'easing presets');
  check(B.eased('inOut', -1) === 0 && B.eased('inOut', 2) === 1, 'easing held to 0..1');
  const fit = B.viewOf({ w: 1600, h: 1200 }, { w: 1920, h: 1080 }, false);
  check(fit.h === 1 && Math.abs(fit.w - 4 / 3 * 0 - (16 / 9) / (4 / 3)) < 1e-12 && Math.abs(fit.x - (1 - fit.w) / 2) < 1e-12, 'Fit: whole picture, centred bars', fit);
  const fill = B.viewOf({ w: 1600, h: 1200 }, { w: 1920, h: 1080 }, true, { x: 0, y: 0, z: 1 });
  check(fill.w === 1 && Math.abs(fill.h - 0.75) < 1e-12 && fill.y === 0, 'Fill: crops top and bottom, a box asked past the edge stays inside', fill);
  const zoomed = B.viewOf({ w: 1600, h: 1200 }, { w: 1920, h: 1080 }, true, { x: 1, y: 1, z: 2 });
  check(Math.abs(zoomed.x + zoomed.w - 1) < 1e-12 && Math.abs(zoomed.y + zoomed.h - 1) < 1e-12, 'a zoomed box in the corner stays inside the picture', zoomed);
  const kb: B.ImageLook = { from: { x: 0.5, y: 0.5, z: 1 }, to: { x: 0.5, y: 0.5, z: 2 } };
  const mid = B.imageView({ w: 1000, h: 1000 }, { w: 1000, h: 1000 }, kb, 1, 2);
  check(Math.abs(mid.w - 0.75) < 1e-12 && Math.abs(mid.x - 0.125) < 1e-12, 'Ken Burns half way: the box edges half way', mid);
  const split = B.imageView({ w: 1000, h: 1000 }, { w: 1000, h: 1000 }, { ...kb, part: [0.5, 1] }, 0, 1);
  check(Math.abs(split.w - mid.w) < 1e-12, 'a split piece starts where the whole clip was at the split', split);
  const keys: B.OverlayKey[] = [{ t: 1, x: 10, y: 10, s: 1, r: 0, o: 1 }, { t: 3, x: 50, y: 30, s: 2, r: 90, o: 0, ease: 'in' }];
  check(JSON.stringify(B.keyValuesAt(keys, 0)) === JSON.stringify({ x: 10, y: 10, s: 1, r: 0, o: 1 }) && B.keyValuesAt(keys, 9)?.x === 50, 'holds the first before and the last after');
  check(B.keyValuesAt(keys, 2)?.x === 30 && B.keyValuesAt(undefined, 2) === null, 'linear half way; none without keyframes');
  const box = B.keyedBox({ x: 0, y: 0, w: 20, h: 10, rotation: 0, opacity: 1 }, keys, 3);
  check(box.w === 40 && box.h === 20 && box.x === 30 && box.y === 20 && box.rotation === 90 && box.opacity === 0, 'keyed box: scaled about its keyframed centre', box);
  check(!B.keysMoving(keys, 1) && B.keysMoving(keys, 1.5) && !B.keysMoving(keys, 3) && !B.keysMoving(keys, 4), 'moving only strictly between two keyframes');
}

function storing(): void {
  check(B.sanitizeImageLook({ fill: false }) === undefined && B.sanitizeImageLook('x') === undefined, 'plain Fit with no framing is not stored');
  const look = B.sanitizeImageLook({ fill: true, from: { x: 2, y: -1, z: 9 }, to: { x: 0.5, y: 0.5, z: 0.2 }, ease: 'bounce', part: [0.5, 0.1], evil: 1 });
  check(JSON.stringify(look) === JSON.stringify({ fill: true, from: { x: 1, y: 0, z: 5 }, to: { x: 0.5, y: 0.5, z: 1 } }), 'framings clamped, unknown easing and a backwards part dropped', look);
  check(B.sanitizeImageLook({ to: { x: 0.5, y: 0.5, z: 2 } }) === undefined, 'an end with no start is not Ken Burns');
  const keys = B.sanitizeKeys([{ t: 2, x: 1, y: 2, s: 50, r: 0, o: 3, ease: 'out' }, { t: 1, x: 0, y: 0, s: 1, r: 0, o: 1, ease: 'linear' }, { t: 2.001, x: 9, y: 9, s: 1, r: 0, o: 1 }, { t: 'x' }], 100);
  check(keys?.length === 2 && keys[0].t === 1 && !('ease' in keys[0]) && keys[1].x === 9 && keys[1].s === 1, 'keyframes sorted, one per moment (last wins), linear not stored', keys);
  check(B.sanitizeKeys([], 10) === undefined && B.sanitizeKeys(Array.from({ length: 200 }, (_, i) => ({ t: i, x: 0, y: 0, s: 1, r: 0, o: 1 })), 1000)?.length === B.MAX_KEYS, 'none stored when empty; at most MAX_KEYS');
  const known = new Map([['pic', 1]]);
  const old = { clips: [{ start: 0, end: 50 }, { start: 100000, end: 100000, hold: 5 }], layouts: [{ at: 0, kind: 'grid' }], overlays: [{ start: 1, end: 9, layer: layer() }], sources: [{ id: 'pic', at: 100000 }] };
  const d = doc(old, 100, known);
  check(!('image' in d.clips[1]) && !('keys' in d.overlays[0]), 'an image clip and an overlay without the new settings come back without new keys');
  check(docHashOf(doc(JSON.parse(JSON.stringify(d)), 100, known)) === docHashOf(d), 'untouched edits hash the same after a round trip');
  const withNew = doc({ ...old, clips: [old.clips[0], { ...old.clips[1], image: { from: { x: 0.2, y: 0.2, z: 1.5 }, to: { x: 0.8, y: 0.8, z: 1 } } }], overlays: [{ ...old.overlays[0], keys: [{ t: 0, x: 5, y: 5, s: 1, r: 0, o: 1 }] }] }, 100, known);
  check(withNew.clips[1].image?.to?.x === 0.8 && withNew.overlays[0].keys?.length === 1, 'Ken Burns and keyframes are kept');
  const plainClip = doc({ ...old, clips: [{ start: 0, end: 50, image: { fill: true } }] }, 100, known);
  check(!('image' in plainClip.clips[0]), 'only freeze-frame (image) clips carry a look');
}

function planner(): void {
  const keys = [{ t: 1, x: 20, y: 20, s: 1, r: 0, o: 1 }, { t: 2, x: 60, y: 40, s: 1.5, r: 45, o: 0.5, ease: 'inOut' }, { t: 3, x: 60, y: 40, s: 1.5, r: 45, o: 0.5 }];
  const d = doc({ clips: [{ start: 0, end: 10 }], overlays: [{ start: 0, end: 5, layer: layer(), keys }] }, 10);
  const cuts = frameCuts(d);
  const tracks = overlayTracks(d, cuts, []);
  const st = planStretches(tracks, 0, 300);
  const moving = st.filter((s) => s.key.includes(':m')).map((s) => s.startFrame);
  check(moving.length === 29 && moving[0] === 31 && moving[28] === 59, 'frames between the first two keyframes drawn one by one (31..59), the rest held', { n: moving.length, first: moving[0], last: moving[moving.length - 1] });
  check(st.filter((s) => s.items.length).length === 29 + 2 && st.length === 29 + 3, 'held before the move and after it (keyframes 2 and 3 are the same place: one stretch), then nothing once it ends', st.filter((s) => s.frames > 1).map((s) => [s.startFrame, s.frames, s.items.length]));
  check(st.every((s) => s.items.every((it) => it.anim && Math.abs(it.anim.at - clockAt(tracks[0].pieces, s.startFrame / FPS)) < 1e-9)), 'each item carries the clock the layer page keys by');
  const L = d.overlays[0].layer;
  const all = keyedLayers(L, d.overlays[0].keys);
  const rect = paintedRect([L], { w: 1920, h: 1080 }, d.overlays);
  let outside = 0;
  for (let f = 0; f <= 150; f++) {
    const b = B.keyedBox(L, d.overlays[0].keys, f / FPS);
    const lb = layerBounds({ ...L, ...b }, { w: 1920, h: 1080 });
    if (rect && (lb.x0 < rect.x - 1 || lb.x1 > rect.x + rect.w + 1 || lb.y0 < rect.y - 1 || lb.y1 > rect.y + rect.h + 1)) outside++;
  }
  check(all.length >= 25 && rect !== null && outside === 0, 'painted area holds the layer at every frame of its move', { places: all.length, rect, outside });
}

async function main(): Promise<void> {
  await twins();
  maths();
  storing();
  planner();
  process.stdout.write(`\n${pass} passed, ${fail} failed\n`);
  process.exit(fail ? 1 : 0);
}

void main().catch((e: unknown) => { process.stdout.write(`FAIL ${(e as Error).stack}\n`); process.exit(1); });
