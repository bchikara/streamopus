/**
 * Drawings on the frame attached to a timecoded comment (tracker
 * collab-frame-annotations; Frame.io's and Ziflow's annotation tools). Stored
 * as small vector shapes, never images: each shape is a tool, a colour from a
 * fixed palette and points normalised to the frame (0..1 for x and y), so a
 * drawing fits any player size. Pure; checked by
 * services/review/__checks__/review-annotations-db.check.ts.
 *
 * Limits (an untrusted body: the review page is public): at most MAX_SHAPES
 * shapes, arrow and box exactly 2 points, a freehand line 2..MAX_PEN_POINTS
 * points, MAX_POINTS points in all, every number finite and inside the frame
 * (rounded to 4 decimals), nothing else kept.
 */

export const ANNOTATION_TOOLS = ['arrow', 'box', 'pen'] as const;
export type AnnotationTool = (typeof ANNOTATION_TOOLS)[number];
export const ANNOTATION_COLOURS = ['red', 'lime', 'yellow', 'blue', 'white'] as const;
export type AnnotationColour = (typeof ANNOTATION_COLOURS)[number];
export const MAX_SHAPES = 20;
export const MAX_PEN_POINTS = 200;
export const MAX_POINTS = 1000;

/** `p`: x1, y1, x2, y2, ... in frame fractions. */
export interface Shape { t: AnnotationTool; c: AnnotationColour; p: number[] }

const round = (n: number) => Math.round(n * 10_000) / 10_000;

function readShape(v: unknown): Shape | string {
  if (!v || typeof v !== 'object') return 'Each drawing must be a shape';
  const o = v as Record<string, unknown>;
  if (!ANNOTATION_TOOLS.includes(o.t as AnnotationTool)) return 'Unknown drawing tool';
  if (!ANNOTATION_COLOURS.includes(o.c as AnnotationColour)) return 'Unknown drawing colour';
  if (!Array.isArray(o.p) || o.p.length % 2 !== 0) return 'A drawing needs pairs of points';
  const points = o.p.length / 2;
  if (o.t === 'pen' ? points < 2 || points > MAX_PEN_POINTS : points !== 2) return o.t === 'pen' ? `A line has 2 to ${MAX_PEN_POINTS} points` : 'An arrow or box has 2 points';
  const p: number[] = [];
  for (const n of o.p) {
    if (typeof n !== 'number' || !Number.isFinite(n) || n < 0 || n > 1) return 'Drawings must stay inside the frame';
    p.push(round(n));
  }
  return { t: o.t as AnnotationTool, c: o.c as AnnotationColour, p };
}

/** The request's `shapes`: absent = none, else cleaned shapes or why they are refused. */
export function readShapes(v: unknown): { shapes: Shape[] } | { error: string } {
  if (v === undefined || v === null) return { shapes: [] };
  if (!Array.isArray(v)) return { error: 'Drawings must be a list' };
  if (v.length > MAX_SHAPES) return { error: `At most ${MAX_SHAPES} drawings on one comment` };
  const shapes: Shape[] = [];
  let total = 0;
  for (const raw of v) {
    const s = readShape(raw);
    if (typeof s === 'string') return { error: s };
    total += s.p.length / 2;
    if (total > MAX_POINTS) return { error: 'That drawing is too detailed. Draw fewer lines.' };
    shapes.push(s);
  }
  return { shapes };
}
