/**
 * Where people sit on an edit's canvas. This is the server's copy of the
 * editor preview's maths (frontend/lib/stage/peopleLayout.ts and
 * frontend/lib/edit/layout.ts), the same maths, so an export
 * frames people exactly as the preview did. The check
 * __checks__/export-layout.check.ts runs both and fails when they differ:
 * change the two together.
 */

export interface Rect { x: number; y: number; w: number; h: number }
export type PeoplePreset = 'auto' | 'spotlight' | 'row' | 'speaker';
export type EditFormat = 'landscape' | 'portrait' | 'square';
export type LayoutKind = 'grid' | 'speaker' | 'solo' | 'split' | 'pip' | 'screen';
export interface Seat { id: string; personId: string; kind: 'camera' | 'screen' | 'voice' }

const MIN_ASPECT = 4 / 5;
const MAX_ASPECT = 16 / 9;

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

function spotlight(n: number, box: Rect, gap: number, featured: number): Rect[] {
  const px: Rect[] = [];
  if (box.h > box.w) {
    const mainH = (box.h - gap) * 0.65;
    const below = autoGrid(n - 1, { x: 0, y: mainH + gap, w: box.w, h: box.h - mainH - gap }, gap, 1);
    for (let i = 0, s = 0; i < n; i++) px.push(i === featured ? { x: 0, y: 0, w: box.w, h: mainH } : below[s++]);
    return px;
  }
  const mainW = (box.w - gap) * 0.72;
  const side = autoGrid(n - 1, { x: mainW + gap, y: 0, w: box.w - mainW - gap, h: box.h }, gap);
  for (let i = 0, s = 0; i < n; i++) px.push(i === featured ? { x: 0, y: 0, w: mainW, h: box.h } : side[s++]);
  return px;
}

/** Tiles for n people in a box of w x h pixels, in percent of the box. */
export function arrangePeople(n: number, size: { w: number; h: number }, opts: { preset?: PeoplePreset; gap?: number; featured?: number } = {}): Rect[] {
  const { preset = 'auto', gap = 16, featured = 0 } = opts;
  const box: Rect = { x: 0, y: 0, w: size.w, h: size.h };
  let px: Rect[];
  if (n <= 0) px = [];
  else if (preset === 'speaker') px = Array.from({ length: n }, (_, i) => (i === featured ? box : { x: 0, y: 0, w: 0, h: 0 }));
  else if (preset === 'row') px = autoGrid(n, box, gap, 1);
  else if (preset === 'spotlight' && n > 1) px = spotlight(n, box, gap, featured);
  else px = autoGrid(n, box, gap);
  return px.map((r) => ({ x: (r.x / size.w) * 100, y: (r.y / size.h) * 100, w: (r.w / size.w) * 100, h: (r.h / size.h) * 100 }));
}

export const CANVAS: Record<EditFormat, { w: number; h: number }> = { landscape: { w: 1920, h: 1080 }, portrait: { w: 1080, h: 1920 }, square: { w: 1080, h: 1080 } };
/** The people box per canvas, percent: the stage's grid layer on 16:9 and its phone-safe / title-safe boxes on 9:16 and 1:1. */
const BOX: Record<EditFormat, Rect> = {
  landscape: { x: 1.25, y: 2.22, w: 97.5, h: 95.56 },
  portrait: { x: 2.5, y: 13, w: 95, h: 62 },
  square: { x: 2.5, y: 4, w: 95, h: 92 },
};

/** `z`: drawn above tiles with a lower number (a picture-in-picture inset). */
export interface SeatRect extends Rect { z?: number }

const NONE: Rect = { x: 0, y: 0, w: 0, h: 0 };
/** A picture-in-picture inset: its width as a share of the box, and its shape. */
const INSET: Record<EditFormat, { share: number; aspect: number }> = { landscape: { share: 0.2, aspect: 16 / 9 }, portrait: { share: 0.3, aspect: 3 / 4 }, square: { share: 0.26, aspect: 1 } };
/** A face reads best in a tile about this shape; side by side picks columns or rows by it. */
const FACE_ASPECT = 1.2;

/** The seat a layout puts first: the focus person's camera (their screen for `screen`), else the first seat. */
export function featuredIndex(seats: Seat[], kind: LayoutKind, focus?: string): number {
  if (kind === 'screen') {
    const screen = seats.findIndex((s) => s.kind === 'screen' && (!focus || s.personId === focus));
    if (screen >= 0) return screen;
    const any = seats.findIndex((s) => s.kind === 'screen');
    if (any >= 0) return any;
  }
  const own = focus ? seats.findIndex((s) => s.personId === focus && s.kind !== 'screen') : -1;
  return own >= 0 ? own : 0;
}

type Size = { w: number; h: number };
const pct = (r: Rect, size: Size): Rect => ({ x: (r.x / size.w) * 100, y: (r.y / size.h) * 100, w: (r.w / size.w) * 100, h: (r.h / size.h) * 100 });

/** Side by side: everyone gets an equal strip, in columns or rows, whichever gives tiles nearer the shape of a face. The featured seat comes first. */
function split(n: number, size: Size, gap: number, first: number): Rect[] {
  const colW = (size.w - gap * (n - 1)) / n;
  const rowH = (size.h - gap * (n - 1)) / n;
  const columns = Math.abs(Math.log(colW / size.h / FACE_ASPECT)) <= Math.abs(Math.log(size.w / rowH / FACE_ASPECT));
  const order = [first, ...Array.from({ length: n }, (_, i) => i).filter((i) => i !== first)];
  const out: Rect[] = [];
  order.forEach((seat, place) => { out[seat] = columns ? { x: place * (colW + gap), y: 0, w: colW, h: size.h } : { x: 0, y: place * (rowH + gap), w: size.w, h: rowH }; });
  return out;
}

/** Picture in picture: the featured seat fills the box; the other people are small insets along the bottom, from the right. Shared screens that are not the large picture are left out. */
function pip(seats: Seat[], size: Size, gap: number, first: number, format: EditFormat): SeatRect[] {
  const w = size.w * INSET[format].share;
  const h = w / INSET[format].aspect;
  const margin = gap * 1.5;
  const room = Math.max(1, Math.floor((size.w - margin * 2 + gap) / (w + gap)));
  let place = 0;
  return seats.map((seat, i) => {
    if (i === first) return { x: 0, y: 0, w: size.w, h: size.h, z: 0 };
    if (seat.kind === 'screen' || place >= room) return NONE;
    const k = place++;
    return { x: size.w - margin - w * (k + 1) - gap * k, y: size.h - margin - h, w, h, z: 1 };
  });
}

/** A shared screen large with the people small: beside it on a wide canvas, in a band under it on a tall or square one. */
function screenLayout(n: number, size: Size, gap: number, first: number): Rect[] | null {
  if (size.w / size.h >= 1.5 || n < 2) return null;
  const bandH = Math.min((size.w * 9) / 16, (size.h - gap) * 0.7);
  const rest = autoGrid(n - 1, { x: 0, y: bandH + gap, w: size.w, h: size.h - bandH - gap }, gap);
  const out: Rect[] = [];
  for (let i = 0, s = 0; i < n; i++) out.push(i === first ? { x: 0, y: 0, w: size.w, h: bandH } : rest[s++]);
  return out;
}

/** The tiles inside the people box, in percent of the box. */
function inBox(seats: Seat[], layout: { kind: LayoutKind; focus?: string }, size: Size, gap: number, format: EditFormat): SeatRect[] {
  const n = seats.length;
  const first = featuredIndex(seats, layout.kind, layout.focus);
  const hasScreen = seats.some((s) => s.kind === 'screen');
  switch (layout.kind) {
    case 'solo': return arrangePeople(n, size, { preset: 'speaker', featured: first, gap });
    case 'split': return n < 2 ? arrangePeople(n, size, { gap }) : split(n, size, gap, layout.focus ? first : 0).map((r) => pct(r, size));
    case 'pip': return n < 2 ? arrangePeople(n, size, { preset: 'speaker', featured: first, gap }) : pip(seats, size, gap, first, format).map((r) => ({ ...pct(r, size), z: r.z }));
    case 'screen': {
      const band = hasScreen ? screenLayout(n, size, gap, first) : null;
      return band ? band.map((r) => pct(r, size)) : arrangePeople(n, size, { preset: 'spotlight', featured: first, gap });
    }
    case 'speaker': return arrangePeople(n, size, { preset: 'spotlight', featured: first, gap });
    default: return arrangePeople(n, size, { preset: 'auto', gap });
  }
}

/** One rectangle per seat, in the order given, in percent of the canvas. A tile of no size is not shown. */
export function seatRects(seats: Seat[], layout: { kind: LayoutKind; focus?: string }, format: EditFormat): SeatRect[] {
  const canvas = CANVAS[format];
  const box = BOX[format];
  const size = { w: (canvas.w * box.w) / 100, h: (canvas.h * box.h) / 100 };
  const rects = inBox(seats, layout, size, canvas.w / 120, format).map((r) => (r.w <= 0 || r.h <= 0 ? { ...NONE } : { x: box.x + (r.x * box.w) / 100, y: box.y + (r.y * box.h) / 100, w: (r.w * box.w) / 100, h: (r.h * box.h) / 100, ...(r.z ? { z: r.z } : {}) }));
  // One picture on screen (one person, Full screen, nobody else in view) fills the whole canvas, edge to edge,
  // as a lone clip does in CapCut and iMovie; the people box only keeps room around several tiles.
  const shown = rects.filter((r) => r.w > 0 && r.h > 0);
  return shown.length === 1 ? rects.map((r) => (r.w > 0 && r.h > 0 ? { x: 0, y: 0, w: 100, h: 100 } : r)) : rects;
}
