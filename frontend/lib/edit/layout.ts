/**
 * Where each person sits on the edit's canvas, for every layout kind, using
 * the stage's own grid maths (lib/stage/peopleLayout.ts) inside the box the
 * stage gives people on that canvas (lib/stage/vertical.ts), so an edit frames
 * people the way the studio did. Percent of the canvas; a tile of no size is
 * not shown. The export has to draw the same rectangles: the rules are all in
 * this file and have no other inputs than the seats, the layout and the canvas.
 * Checked by lib/edit/__checks__/doc.check.mjs and compose.check.mjs.
 */

import { arrangePeople, autoGrid, type Rect } from '../stage/peopleLayout';
import type { EditFormat, LayoutKind } from './doc';

export type { Rect };
export interface Seat { id: string; personId: string; kind: 'camera' | 'screen' | 'voice' }
/** `z`: drawn above tiles with a lower number (a picture-in-picture inset). */
export interface SeatRect extends Rect { z?: number }

const CANVAS: Record<EditFormat, { w: number; h: number }> = { landscape: { w: 1920, h: 1080 }, portrait: { w: 1080, h: 1920 }, square: { w: 1080, h: 1080 } };
/** The people box per canvas, percent: the stage's grid layer on 16:9 and its phone-safe / title-safe boxes on 9:16 and 1:1. */
const BOX: Record<EditFormat, Rect> = {
  landscape: { x: 1.25, y: 2.22, w: 97.5, h: 95.56 },
  portrait: { x: 2.5, y: 13, w: 95, h: 62 },
  square: { x: 2.5, y: 4, w: 95, h: 92 },
};
export const canvasOf = (format: EditFormat) => CANVAS[format];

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

/** One rectangle per seat, in the order given. */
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
