import { curveAt, gainsOf, saturationMatrix, type Picture } from './picture';
import { videoTurn, type TurnPoints } from './videoTurn';

/**
 * The preview's colour filter, built so the preview shows what the browser shows when it plays the exported file.
 * The browser may draw a video into the page through a curve of its own (videoTurn.ts: macOS Chrome turns BT.709 into
 * sRGB, a grey stored as 128 drawn as 139; Linux Chrome draws the file's values), and a CSS filter runs on that. The
 * export applies the colour to the file's own values, and the player then does the same turn. So the filter first
 * undoes the turn, applies the colour (picture.ts), and turns again:
 *   display(colour(raw)) = T(colour(T^-1(T(raw))))
 * The curves and T^-1 are one table per channel, then the saturation matrix, then T as a second table. The turn is
 * the one this browser measured (videoTurn.ts measureVideoTurn); with no turn both tables are the plain colour.
 * Reading a frame into a canvas gives the file's own values (no turn), so the canvas variant (`raw`) is the plain colour.
 */

function through(points: ReadonlyArray<readonly [number, number]>, v: number, from: 0 | 1): number {
  const to = from === 0 ? 1 : 0;
  const x = Math.min(255, Math.max(0, v * 255));
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1];
    const b = points[i];
    if (x <= b[from]) return (a[to] + ((b[to] - a[to]) * (x - a[from])) / Math.max(1e-9, b[from] - a[from])) / 255;
  }
  return 1;
}

/** The file's value to what the browser draws (0..1), and back; `points` defaults to this browser's turn. */
export const displayTurn = (v: number, points: TurnPoints = videoTurn().points): number => through(points, v, 0);
export const displayUnturn = (s: number, points: TurnPoints = videoTurn().points): number => through(points, s, 1);

export interface FilterSpec { first: [number[], number[], number[]]; matrix: number[]; last: number[] | null }

const N = 256;

/** The filter's three steps for a picture. `raw`: for a canvas that holds the file's own values. */
export function filterSpec(p: Picture, raw = false, points: TurnPoints = videoTurn().points): FilterSpec {
  const g = gainsOf(p);
  const one = (ch: number) => Array.from({ length: N }, (_, i) => { const x = i / (N - 1); return curveAt(raw ? x : displayUnturn(x, points), g[ch], p.brightness ?? 0, p.contrast ?? 0); });
  const first = [one(0), one(1), one(2)] as FilterSpec['first'];
  return { first, matrix: saturationMatrix(p.saturation ?? 0), last: raw ? null : Array.from({ length: N }, (_, i) => displayTurn(i / (N - 1), points)) };
}
