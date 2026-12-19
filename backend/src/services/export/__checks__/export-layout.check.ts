// Proves the export frames people exactly as the editor preview does.
//
//   run (from backend/):  npx tsx src/services/export/__checks__/export-layout.check.ts
//
// The server has its own copy of the people-grid maths (../peopleLayout.ts)
// because the backend cannot import frontend code. This check loads the
// preview's own files (frontend/lib/edit/layout.ts and
// frontend/lib/stage/peopleLayout.ts) and compares every rectangle for every
// canvas, layout kind, number of people, focus and mix of cameras, voices and
// screens. If someone changes one side only, this fails.

import path from 'path';
import { arrangePeople, autoGrid, seatRects, CANVAS, type EditFormat, type LayoutKind, type PeoplePreset, type Rect, type Seat } from '../peopleLayout';
import { canvasFor, planTimeline, type Resolution } from '../planTimeline';
import { sanitizeEditDoc } from '../../../utils/editSchema';

let pass = 0;
let fail = 0;
function check(cond: boolean, name: string, detail?: unknown): void {
  if (cond) pass++;
  else { fail++; process.stdout.write(`  FAIL ${name}${detail !== undefined ? ` — ${JSON.stringify(detail)}` : ''}\n`); }
}

interface PreviewLayout {
  seatRects: (seats: Seat[], layout: { kind: LayoutKind; focus?: string }, format: EditFormat) => Rect[];
  canvasOf: (format: EditFormat) => { w: number; h: number };
}
interface PreviewPeople {
  arrangePeople: (n: number, size: { w: number; h: number }, opts?: { preset?: PeoplePreset; gap?: number; featured?: number }) => Rect[];
  autoGrid: (n: number, box: Rect, gap: number, maxRows?: number) => Rect[];
}

type Z = Rect & { z?: number };
const same = (a: Z[], b: Z[]) => a.length === b.length && a.every((r, i) => (['x', 'y', 'w', 'h'] as const).every((k) => Math.abs(r[k] - b[i][k]) < 1e-9) && (r.z ?? 0) === (b[i].z ?? 0));
const id = (n: number) => n.toString(16).padStart(24, '0');

function seatMixes(n: number): Seat[][] {
  const cameras: Seat[] = Array.from({ length: n }, (_, i) => ({ id: `${id(i)}:camera`, personId: id(i), kind: 'camera' }));
  const voices: Seat[] = cameras.map((s, i) => (i % 2 ? { ...s, id: `${s.personId}:voice`, kind: 'voice' } : s));
  const withScreen: Seat[] = n > 0 ? [...cameras.slice(0, 1), { id: `${id(0)}:screen`, personId: id(0), kind: 'screen' }, ...cameras.slice(1)] : [];
  return [cameras, voices, withScreen];
}

async function main() {
  const frontend = path.resolve(__dirname, '../../../../../frontend/lib');
  const preview = (await import(path.join(frontend, 'edit/layout.ts'))) as PreviewLayout;
  const people = (await import(path.join(frontend, 'stage/peopleLayout.ts'))) as PreviewPeople;

  const formats: EditFormat[] = ['landscape', 'portrait', 'square'];
  const kinds: LayoutKind[] = ['grid', 'speaker', 'solo', 'split', 'pip', 'screen'];
  let compared = 0;
  for (const format of formats) {
    check(JSON.stringify(preview.canvasOf(format)) === JSON.stringify(CANVAS[format]), `canvas size: ${format}`);
    for (const kind of kinds) for (let n = 0; n <= 13; n++) for (const seats of seatMixes(n)) {
      const focuses = [undefined, ...seats.slice(0, 3).map((s) => s.personId), id(999)];
      for (const focus of focuses) {
        const mine = seatRects(seats, { kind, focus }, format);
        const theirs = preview.seatRects(seats, { kind, focus }, format);
        compared++;
        check(same(mine, theirs), `seatRects ${format} ${kind} n=${seats.length} focus=${focus ?? '-'}`, { mine: mine.slice(0, 2), theirs: theirs.slice(0, 2) });
      }
    }
  }
  for (const preset of ['auto', 'spotlight', 'row', 'speaker'] as PeoplePreset[]) for (let n = 0; n <= 13; n++) {
    for (const size of [{ w: 1872, h: 1032 }, { w: 1026, h: 1190.4 }, { w: 500, h: 500 }, { w: 300, h: 900 }]) for (const gap of [0, 9, 16]) for (const featured of [0, 1, n - 1]) {
      compared++;
      check(same(arrangePeople(n, size, { preset, gap, featured }), people.arrangePeople(n, size, { preset, gap, featured })), `arrangePeople ${preset} n=${n} ${size.w}x${size.h} gap=${gap} featured=${featured}`);
    }
  }
  for (let n = 1; n <= 13; n++) for (const maxRows of [1, 2, n]) {
    const box = { x: 40, y: 20, w: 1300, h: 700 };
    compared++;
    check(same(autoGrid(n, box, 12, maxRows), people.autoGrid(n, box, 12, maxRows)), `autoGrid n=${n} maxRows=${maxRows}`);
  }
  check(compared > 2000, 'enough cases were compared', compared);

  // What the export relies on beyond equality.
  const two: Seat[] = seatMixes(2)[0];
  const solo = seatRects(two, { kind: 'solo', focus: id(1) }, 'landscape');
  check(solo[0].w === 0 && solo[1].w > 90, 'solo: only the focus has a size', solo);
  const inset = seatRects(two, { kind: 'pip', focus: id(0) }, 'landscape');
  check(inset[0].w > 90 && (inset[1].z ?? 0) > (inset[0].z ?? 0) && inset[1].w < 25, 'picture in picture: the inset is small and drawn over the large picture', inset);
  const speaker = seatRects(two, { kind: 'speaker', focus: id(1) }, 'landscape');
  check(speaker[1].w > speaker[0].w * 2, 'speaker: the focus is the large tile', speaker);
  for (const format of formats) {
    const rects = seatRects(seatMixes(5)[0], { kind: 'grid' }, format);
    check(rects.every((r) => r.x >= 0 && r.y >= 0 && r.x + r.w <= 100 + 1e-9 && r.y + r.h <= 100 + 1e-9), `grid stays on the canvas: ${format}`);
  }

  // The planner's pixel tiles (what ffmpeg is told to draw) against the preview's rectangles, for every kind, canvas and size.
  let tiles = 0;
  let worstPx = 0;
  for (const format of formats) for (const kind of kinds) for (const resolution of ['720p', '1080p', '4k'] as Resolution[]) for (let n = 1; n <= 6; n++) {
    const people = Array.from({ length: n }, (_, i) => ({ id: id(i + 1), name: `P${i}`, video: { trackId: `v${i}`, url: '', format: 'video/mp4', duration: 60 }, ...(i === 1 ? { screen: { trackId: 's1', url: '', format: 'video/mp4', duration: 60 } } : {}) }));
    const clean = sanitizeEditDoc({ format, clips: [{ start: 0, end: 10 }], layouts: [{ at: 0, kind, focus: id(Math.min(2, n)) }] }, 60);
    if (!clean.ok) throw new Error(clean.message);
    const plan = planTimeline(clean.doc, { people }, resolution);
    const canvas = canvasFor(format, resolution);
    const seats: Seat[] = people.flatMap((p) => [{ id: `${p.id}:camera`, personId: p.id, kind: 'camera' as const }, ...(p.screen ? [{ id: `${p.id}:screen`, personId: p.id, kind: 'screen' as const }] : [])]);
    const theirs = preview.seatRects(seats, { kind, focus: id(Math.min(2, n)) }, format) as Z[];
    const shown = seats.map((seat, i) => ({ seat, r: theirs[i] })).filter((x) => x.r.w > 0 && x.r.h > 0);
    check(plan.segments.length === 1 && plan.segments[0].tiles.length === shown.length, `planner draws the seats the preview shows: ${format} ${kind} ${resolution} n=${n}`, [plan.segments[0]?.tiles.length, shown.length]);
    for (const { seat, r } of shown) {
      const t = plan.segments[0].tiles.find((x) => x.seatId === seat.id);
      const want = { x: (r.x / 100) * canvas.w, y: (r.y / 100) * canvas.h, w: (r.w / 100) * canvas.w, h: (r.h / 100) * canvas.h };
      const off = t ? Math.max(Math.abs(t.x - want.x), Math.abs(t.y - want.y), Math.abs(t.x + t.w - want.x - want.w), Math.abs(t.y + t.h - want.y - want.h)) : 999;
      worstPx = Math.max(worstPx, off);
      tiles++;
      check(off <= 2, `planner tile within 2 px of the preview: ${format} ${kind} ${resolution} n=${n} ${seat.id}`, { t, want });
    }
    // Drawn in the preview's order: a tile with a higher z comes later.
    const order = plan.segments[0].tiles.map((t) => (shown.find((x) => x.seat.id === t.seatId)?.r.z ?? 0));
    check(order.every((z, i) => i === 0 || z >= order[i - 1]), `planner draws insets over the large picture: ${format} ${kind} ${resolution} n=${n}`, order);
  }
  check(tiles > 500, 'enough planner tiles were compared', tiles);

  process.stdout.write(`\n${pass} passed, ${fail} failed (${compared} layouts and ${tiles} planner tiles compared with the preview, worst ${worstPx.toFixed(2)} px)\n`);
  process.exit(fail ? 1 : 0);
}

main().catch((err) => {
  process.stderr.write(`check crashed: ${(err as Error).stack ?? err}\n`);
  process.exit(1);
});
