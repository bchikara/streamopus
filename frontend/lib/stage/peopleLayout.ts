/**
 * Where people sit inside a box (docs/setups/08-people-layouts-placement.md).
 * Tiles are cropped to fill (any shape from 4:5 to 16:9), so the grid picks
 * the arrangement with the biggest faces instead of fixed 16:9 boxes with
 * black around them: 3 people sit in one row, 5 become 3 + 2 with the short
 * row widened, and nobody is left alone in a corner of empty space.
 * Works in pixels of the box, returns percent of the box.
 */

export interface Rect { x: number; y: number; w: number; h: number }
export type PeoplePreset = 'auto' | 'spotlight' | 'row' | 'speaker';

const MIN_ASPECT = 4 / 5;
const MAX_ASPECT = 16 / 9;
/** More than this many people: the rest collapse into a "+N" tile. */
export const MAX_TILES = 12;

/** Split n people into r rows, fuller rows on top. */
function rowCounts(n: number, r: number): number[] {
  const base = Math.floor(n / r), extra = n % r;
  return Array.from({ length: r }, (_, i) => base + (i < extra ? 1 : 0));
}

function rowsLayout(counts: number[], box: Rect, gap: number): { rects: Rect[]; h: number } {
  const r = counts.length;
  let h = (box.h - gap * (r - 1)) / r;
  for (const k of counts) h = Math.min(h, ((box.w - gap * (k - 1)) / k) / MIN_ASPECT);
  const totalH = h * r + gap * (r - 1);
  let y = box.y + (box.h - totalH) / 2;
  const rects: Rect[] = [];
  for (const k of counts) {
    const w = Math.min((box.w - gap * (k - 1)) / k, h * MAX_ASPECT);
    const rowW = w * k + gap * (k - 1);
    let x = box.x + (box.w - rowW) / 2;
    for (let i = 0; i < k; i++) { rects.push({ x, y, w, h }); x += w + gap; }
    y += h + gap;
  }
  return { rects, h };
}

/** Biggest faces (tile height, since cameras crop to fill); a near-tie goes to the option that fills the box. */
export function autoGrid(n: number, box: Rect, gap: number, maxRows = n): Rect[] {
  if (n <= 0) return [];
  const options = Array.from({ length: Math.min(n, maxRows) }, (_, i) => {
    const l = rowsLayout(rowCounts(n, i + 1), box, gap);
    const fill = l.rects.reduce((a, t) => a + t.w * t.h, 0) / (box.w * box.h);
    return { ...l, fill };
  });
  const best = options.reduce((a, b) => (b.h > a.h ? b : a));
  const filling = options.filter((o) => o.fill >= 0.85 && o.h >= best.h * 0.8).sort((a, b) => b.h - a.h)[0];
  return (filling ?? best).rects;
}

/**
 * Tiles for n people in a box of w x h pixels, in percent of the box.
 * `featured` is the person Spotlight and Active speaker put first.
 */
export function arrangePeople(n: number, size: { w: number; h: number }, opts: { preset?: PeoplePreset; gap?: number; featured?: number } = {}): Rect[] {
  const { preset = 'auto', gap = 16, featured = 0 } = opts;
  const box: Rect = { x: 0, y: 0, w: size.w, h: size.h };
  let px: Rect[];
  if (n <= 0) px = [];
  else if (preset === 'speaker') px = Array.from({ length: n }, (_, i) => (i === featured ? box : { x: 0, y: 0, w: 0, h: 0 }));
  else if (preset === 'row') px = autoGrid(n, box, gap, 1);
  else if (preset === 'spotlight' && n > 1 && box.h > box.w) {
    // Tall box (9:16): the featured person takes the top 65%, everyone else shares one row below (docs/setups/08).
    const mainH = (box.h - gap) * 0.65;
    const below = autoGrid(n - 1, { x: 0, y: mainH + gap, w: box.w, h: box.h - mainH - gap }, gap, 1);
    px = [];
    for (let i = 0, s = 0; i < n; i++) px.push(i === featured ? { x: 0, y: 0, w: box.w, h: mainH } : below[s++]);
  } else if (preset === 'spotlight' && n > 1) {
    const mainW = (box.w - gap) * 0.72;
    const side = autoGrid(n - 1, { x: mainW + gap, y: 0, w: box.w - mainW - gap, h: box.h }, gap);
    px = [];
    for (let i = 0, s = 0; i < n; i++) px.push(i === featured ? { x: 0, y: 0, w: mainW, h: box.h } : side[s++]);
  } else px = autoGrid(n, box, gap);
  return px.map((r) => ({ x: (r.x / size.w) * 100, y: (r.y / size.h) * 100, w: (r.w / size.w) * 100, h: (r.h / size.h) * 100 }));
}
