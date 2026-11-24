import { curveAt, gainsOf, saturationMatrix, type Picture } from './picture';

/**
 * The preview's colour filter, built so the preview shows what Chrome shows when it plays the exported
 * file. Chrome draws a video into the page after turning its BT.709 transfer into sRGB (a grey stored as
 * 128 is drawn as 139; measured below), and a CSS filter runs on that. The
 * export applies the colour to the file's own values, and the player then does the same turn. So the
 * filter first undoes the turn, applies the colour (picture.ts), and turns again:
 *   display(colour(raw)) = T(colour(T^-1(T(raw))))
 * The curves and T^-1 are one table per channel, then the saturation matrix, then T as a second table.
 * Reading a frame into a canvas gives the file's own values (no turn), so the canvas variant (`raw`)
 * is the plain colour.
 */

/**
 * Chrome's turn, measured (2026-11-23, Chrome 157 on macOS, sRGB output): a grey ramp video, the file's own
 * values (ffmpeg, exact BT.709) against what Chrome draws. Above a quarter it is the BT.709-to-sRGB maths
 * within a level; near black Chrome stays darker than that maths (8 is drawn as 4, the maths says 20), so
 * the measured points are used, joined by straight lines. File value -> drawn value, 0..255.
 */
const TURN: ReadonlyArray<readonly [number, number]> = [[0,0],[3,1],[8,4],[12,8],[16,14],[20,19],[24,26],[28,30],[31,35],[36,40],[40,45],[44,50],[48,54],[52,60],[56,64],[61,69],[64,73],[68,77],[72,82],[76,86],[80,91],[84,94],[88,99],[92,103],[95,107],[100,111],[104,115],[108,120],[112,123],[116,128],[120,131],[125,136],[128,139],[132,143],[136,147],[140,151],[144,155],[148,158],[153,163],[156,166],[160,169],[164,174],[168,177],[172,181],[176,185],[180,189],[184,192],[187,195],[192,199],[196,203],[200,207],[204,210],[208,214],[212,217],[217,221],[220,225],[224,228],[228,232],[232,235],[236,239],[240,242],[245,246],[248,249],[252,252],[255,255]];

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

/** The file's value to what Chrome draws (0..1), and back. */
export const displayTurn = (v: number): number => through(TURN, v, 0);
export const displayUnturn = (s: number): number => through(TURN, s, 1);

export interface FilterSpec { first: [number[], number[], number[]]; matrix: number[]; last: number[] | null }

const N = 256;

/** The filter's three steps for a picture. `raw`: for a canvas that holds the file's own values. */
export function filterSpec(p: Picture, raw = false): FilterSpec {
  const g = gainsOf(p);
  const one = (ch: number) => Array.from({ length: N }, (_, i) => { const x = i / (N - 1); return curveAt(raw ? x : displayUnturn(x), g[ch], p.brightness ?? 0, p.contrast ?? 0); });
  const first = [one(0), one(1), one(2)] as FilterSpec['first'];
  return { first, matrix: saturationMatrix(p.saturation ?? 0), last: raw ? null : Array.from({ length: N }, (_, i) => displayTurn(i / (N - 1))) };
}
