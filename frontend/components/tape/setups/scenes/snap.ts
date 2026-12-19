import type { Layer } from '@/lib/stage/scene';

/** Snapping lines for the editor: canvas edges and centre, plus every other visible layer's edges and centre. */
export function snapLines(layers: Layer[], except: string | string[]): { xs: number[]; ys: number[] } {
  const skip = new Set(Array.isArray(except) ? except : [except]);
  const xs = [0, 50, 100];
  const ys = [0, 50, 100];
  layers.filter((l) => l.visible && !skip.has(l.id)).forEach((l) => {
    xs.push(l.x, l.x + l.w / 2, l.x + l.w);
    ys.push(l.y, l.y + l.h / 2, l.y + l.h);
  });
  return { xs, ys };
}

const THRESHOLD = 0.8; // percent of the canvas

/** Snap a moving box: returns the shift to apply and the guide line hit, per axis. */
export function snapMove(start: number, size: number, lines: number[]): { shift: number; guide: number | null } {
  let best: { shift: number; guide: number | null } = { shift: 0, guide: null };
  let bestDist = THRESHOLD;
  for (const edge of [start, start + size / 2, start + size]) {
    for (const line of lines) {
      const d = Math.abs(line - edge);
      if (d < bestDist) { bestDist = d; best = { shift: line - edge, guide: line }; }
    }
  }
  return best;
}

/** Snap a single moving edge (during resize). */
export function snapEdge(edge: number, lines: number[]): { value: number; guide: number | null } {
  for (const line of lines) if (Math.abs(line - edge) < THRESHOLD) return { value: line, guide: line };
  return { value: edge, guide: null };
}
