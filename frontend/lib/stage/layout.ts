/**
 * Where each tile sits on the 16:9 stage, in percent of the canvas so the same
 * layout renders identically at any size (studio preview or the 1920x1080
 * stream). S0 has one automatic layout: a screen share takes the main area
 * with people in a side column; otherwise people share a grid that grows
 * 1 → 2 → 2x2 → 3x2 → 3x3. Presets and scenes arrive in S1.
 */

export interface Rect { x: number; y: number; w: number; h: number }

const PAD = 2.5; // outer margin, % of width
const GAP = 1.2; // gap between tiles, % of width
const ASPECT = 16 / 9;

/** Height in % of canvas height for a box `w` % of canvas width wide at 16:9. */
const hFor = (w: number) => w; // both are % of a 16:9 canvas, so a 16:9 tile has equal % width and height

function grid(count: number, area: Rect): Rect[] {
  if (count === 0) return [];
  const cols = count <= 1 ? 1 : count <= 4 ? 2 : 3;
  const rows = Math.ceil(count / cols);
  const gapY = GAP * ASPECT; // keep the gap visually equal in both directions
  let w = (area.w - GAP * (cols - 1)) / cols;
  let h = hFor(w);
  const maxH = (area.h - gapY * (rows - 1)) / rows;
  if (h > maxH) { h = maxH; w = h; }
  const usedH = rows * h + gapY * (rows - 1);
  const top = area.y + (area.h - usedH) / 2;
  const rects: Rect[] = [];
  for (let i = 0; i < count; i++) {
    const r = Math.floor(i / cols);
    const inRow = r === rows - 1 ? count - r * cols : cols;
    const rowW = inRow * w + GAP * (inRow - 1);
    const left = area.x + (area.w - rowW) / 2;
    rects.push({ x: left + (i % cols) * (w + GAP), y: top + r * (h + gapY), w, h });
  }
  return rects;
}

/** Rects for the screen share (if any) followed by one per person, in order. */
export function autoLayout(people: number, hasScreen: boolean): { screen: Rect | null; people: Rect[] } {
  const full: Rect = { x: PAD, y: PAD * ASPECT, w: 100 - PAD * 2, h: 100 - PAD * ASPECT * 2 };
  if (!hasScreen) return { screen: null, people: grid(people, full) };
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
