/**
 * Where each person sits on the edit's canvas, using the stage's own grid
 * maths (lib/stage/peopleLayout.ts) inside the box the stage gives people on
 * that canvas (lib/stage/vertical.ts), so an edit frames people the way the
 * studio did. Percent of the canvas; a tile of no size is not shown.
 * Checked by lib/edit/__checks__/doc.check.mjs.
 */

import { arrangePeople, type PeoplePreset, type Rect } from '../stage/peopleLayout';
import type { EditFormat, LayoutKind } from './doc';

export type { Rect };
export interface Seat { id: string; personId: string; kind: 'camera' | 'screen' | 'voice' }

const CANVAS: Record<EditFormat, { w: number; h: number }> = { landscape: { w: 1920, h: 1080 }, portrait: { w: 1080, h: 1920 }, square: { w: 1080, h: 1080 } };
/** The people box per canvas, percent: the stage's grid layer on 16:9 and its phone-safe / title-safe boxes on 9:16 and 1:1. */
const BOX: Record<EditFormat, Rect> = {
  landscape: { x: 1.25, y: 2.22, w: 97.5, h: 95.56 },
  portrait: { x: 2.5, y: 13, w: 95, h: 62 },
  square: { x: 2.5, y: 4, w: 95, h: 92 },
};
export const canvasOf = (format: EditFormat) => CANVAS[format];

/**
 * How each layout kind is drawn for now: `grid` shares the frame, `speaker`
 * makes the focus large with the rest beside it, `solo` shows only the focus,
 * `split` puts everyone in one row, and `screen` makes a shared screen the
 * large tile. `pip` is drawn as `speaker` until it gets its own design.
 */
const PRESET: Record<LayoutKind, PeoplePreset> = { grid: 'auto', speaker: 'spotlight', solo: 'speaker', split: 'row', pip: 'spotlight', screen: 'spotlight' };

function featuredIndex(seats: Seat[], kind: LayoutKind, focus?: string): number {
  if (kind === 'screen') {
    const screen = seats.findIndex((s) => s.kind === 'screen' && (!focus || s.personId === focus));
    if (screen >= 0) return screen;
  }
  const own = focus ? seats.findIndex((s) => s.personId === focus && s.kind !== 'screen') : -1;
  return own >= 0 ? own : 0;
}

/** One rectangle per seat, in the order given. */
export function seatRects(seats: Seat[], layout: { kind: LayoutKind; focus?: string }, format: EditFormat): Rect[] {
  const canvas = CANVAS[format];
  const box = BOX[format];
  const size = { w: (canvas.w * box.w) / 100, h: (canvas.h * box.h) / 100 };
  const inner = arrangePeople(seats.length, size, { preset: PRESET[layout.kind], featured: featuredIndex(seats, layout.kind, layout.focus), gap: canvas.w / 120 });
  return inner.map((r) => ({ x: box.x + (r.x * box.w) / 100, y: box.y + (r.y * box.h) / 100, w: (r.w * box.w) / 100, h: (r.h * box.h) / 100 }));
}
