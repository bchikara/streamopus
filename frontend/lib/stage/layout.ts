/**
 * Where each tile sits on the 16:9 stage, in percent of the canvas so the same
 * layout renders identically at any size (studio preview or the 1920x1080
 * stream). A screen share takes the main area with people in a side column;
 * otherwise people fill the frame (lib/stage/peopleLayout.ts).
 */

import { arrangePeople, type Rect } from './peopleLayout';

export type { Rect };

const PAD = 2.5; // outer margin, % of width
const GAP = 1.2; // gap between tiles, % of width
const ASPECT = 16 / 9;

/** Height in % of canvas height for a box `w` % of canvas width wide at 16:9. */
const hFor = (w: number) => w; // both are % of a 16:9 canvas, so a 16:9 tile has equal % width and height

/** Rects for the screen share (if any) followed by one per person, in order. */
export function autoLayout(people: number, hasScreen: boolean): { screen: Rect | null; people: Rect[] } {
  const full: Rect = { x: PAD, y: PAD * ASPECT, w: 100 - PAD * 2, h: 100 - PAD * ASPECT * 2 };
  if (!hasScreen) {
    // People fill the frame with the biggest faces (docs/setups/08), inside the outer margin.
    const inner = arrangePeople(people, { w: (full.w / 100) * 1920, h: (full.h / 100) * 1080 });
    return { screen: null, people: inner.map((r) => ({ x: full.x + (r.x / 100) * full.w, y: full.y + (r.y / 100) * full.h, w: (r.w / 100) * full.w, h: (r.h / 100) * full.h })) };
  }
  const sideW = people > 0 ? 20 : 0;
  const screen: Rect = { x: full.x, y: full.y, w: full.w - (sideW ? sideW + GAP : 0), h: full.h };
  const column: Rect = { x: full.x + screen.w + GAP, y: full.y, w: sideW, h: full.h };
  const tileH = Math.min(hFor(sideW), people ? (column.h - GAP * ASPECT * (people - 1)) / people : 0);
  const tileW = tileH;
  const stackH = people * tileH + GAP * ASPECT * (people - 1);
  const top = column.y + (column.h - stackH) / 2;
  return {
    screen,
    people: Array.from({ length: people }, (_, i) => ({ x: column.x + (sideW - tileW) / 2, y: top + i * (tileH + GAP * ASPECT), w: tileW, h: tileH })),
  };
}
