/**
 * Drawing on the program while presenting (tracker web-annotation): pen,
 * highlighter, laser pointer, spotlight and clear, drawn by the host, a
 * producer or a guest presenter and shown on the stream. Every coordinate is a
 * fraction of the program canvas (0..1 across, 0..1 down), so the studio
 * preview, the presenter window and the stream renderer draw the same marks at
 * any size. Mirrors frontend lib/stage/annotation.ts (same op shapes, same reducer).
 *
 * Ops arrive in small batches (the drawing client flushes every ~50 ms):
 * - stroke: starts or continues stroke `id` with flat points [x, y, x, y, ...]
 * - laser: transient pointer points [x, y, d, ...] where d is ms into the batch (never stored)
 * - spot: the spotlight circle, or `off`
 * - clear: removes every stroke and the spotlight
 * - keep: whether strokes stay when the slide changes (off by default: a new slide starts clean)
 *
 * Lifetime (Zoom annotate, Google Meet annotations, Teams PowerPoint Live
 * inking all work this way): marks belong to what is on screen, so a new
 * slide or a switch to another scene clears the strokes unless Keep is on;
 * when the presentation stops (no deck on air any more) or the session ends,
 * everything goes, Keep included, so nothing returns in the next show.
 *
 * Pure: checked by utils/__checks__/annotation.check.ts.
 */

export const ANNOT_TOOLS = ['pen', 'highlighter'] as const;
export type AnnotTool = (typeof ANNOT_TOOLS)[number];
export const ANNOT_COLORS = ['lime', 'white', 'red'] as const;
export type AnnotColor = (typeof ANNOT_COLORS)[number];

export type AnnotOp =
  | { t: 'stroke'; id: string; tool: AnnotTool; color: AnnotColor; pts: number[] }
  | { t: 'laser'; pts: number[] }
  | { t: 'spot'; x: number; y: number; r: number }
  | { t: 'spot'; off: true }
  | { t: 'clear' }
  | { t: 'keep'; on: boolean };

export interface Stroke { id: string; tool: AnnotTool; color: AnnotColor; pts: number[] }
export interface Spot { x: number; y: number; r: number }
export interface AnnotState { strokes: Stroke[]; spot: Spot | null; keep: boolean }

export const EMPTY_ANNOT: AnnotState = { strokes: [], spot: null, keep: false };
export const MAX_OPS_PER_BATCH = 32;
export const MAX_POINTS_PER_OP = 256;
export const MAX_POINTS_PER_STROKE = 4000;
export const MAX_STROKES = 300;
export const SPOT_MIN_R = 0.04;
export const SPOT_MAX_R = 0.45;
/** Longest a laser batch may say it spans; anything later is pulled in. */
export const MAX_LASER_SPAN_MS = 1000;

const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));
const round4 = (n: number) => Math.round(n * 10_000) / 10_000;
const isNum = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n);
const oneOf = <T extends string>(v: unknown, list: readonly T[]): T | null => (typeof v === 'string' && (list as readonly string[]).includes(v) ? (v as T) : null);

/** A flat list of numbers in groups of `size`, the first two of each group clamped to the canvas. */
export function cleanPoints(raw: unknown, size: 2 | 3): number[] {
  if (!Array.isArray(raw)) return [];
  const out: number[] = [];
  const groups = Math.min(MAX_POINTS_PER_OP, Math.floor(raw.length / size));
  for (let i = 0; i < groups; i++) {
    const g = raw.slice(i * size, i * size + size);
    if (!g.every(isNum)) continue;
    out.push(round4(clamp(g[0], 0, 1)), round4(clamp(g[1], 0, 1)));
    if (size === 3) out.push(Math.round(clamp(g[2], 0, MAX_LASER_SPAN_MS)));
  }
  return out;
}

function cleanOp(raw: unknown): AnnotOp | null {
  if (!raw || typeof raw !== 'object') return null;
  const o = raw as Record<string, unknown>;
  switch (o.t) {
    case 'stroke': {
      const tool = oneOf(o.tool, ANNOT_TOOLS);
      const color = oneOf(o.color, ANNOT_COLORS);
      const id = typeof o.id === 'string' && /^[\w-]{1,24}$/.test(o.id) ? o.id : null;
      const pts = cleanPoints(o.pts, 2);
      return tool && color && id && pts.length ? { t: 'stroke', id, tool, color, pts } : null;
    }
    case 'laser': {
      const pts = cleanPoints(o.pts, 3);
      return pts.length ? { t: 'laser', pts } : null;
    }
    case 'spot':
      if (o.off === true) return { t: 'spot', off: true };
      if (!isNum(o.x) || !isNum(o.y) || !isNum(o.r)) return null;
      return { t: 'spot', x: round4(clamp(o.x, 0, 1)), y: round4(clamp(o.y, 0, 1)), r: round4(clamp(o.r, SPOT_MIN_R, SPOT_MAX_R)) };
    case 'clear': return { t: 'clear' };
    case 'keep': return typeof o.on === 'boolean' ? { t: 'keep', on: o.on } : null;
    default: return null;
  }
}

/** Only well-formed ops, bounded in count and size; anything else is dropped. */
export function sanitizeOps(raw: unknown): AnnotOp[] {
  if (!Array.isArray(raw)) return [];
  return raw.slice(0, MAX_OPS_PER_BATCH).map(cleanOp).filter((x): x is AnnotOp => x !== null);
}

function addStroke(strokes: Stroke[], op: Extract<AnnotOp, { t: 'stroke' }>): Stroke[] {
  const at = strokes.findIndex((s) => s.id === op.id);
  if (at < 0) {
    const next = [...strokes, { id: op.id, tool: op.tool, color: op.color, pts: op.pts.slice(0, MAX_POINTS_PER_STROKE * 2) }];
    // The oldest marks go first when a session draws a lot without clearing.
    return next.length > MAX_STROKES ? next.slice(next.length - MAX_STROKES) : next;
  }
  const s = strokes[at];
  if (s.pts.length >= MAX_POINTS_PER_STROKE * 2) return strokes;
  const copy = strokes.slice();
  copy[at] = { ...s, pts: [...s.pts, ...op.pts].slice(0, MAX_POINTS_PER_STROKE * 2) };
  return copy;
}

/** The lasting state after a batch (laser points pass through and leave nothing). */
export function applyOps(state: AnnotState, ops: AnnotOp[]): AnnotState {
  let s = state;
  for (const op of ops) {
    if (op.t === 'stroke') s = { ...s, strokes: addStroke(s.strokes, op) };
    else if (op.t === 'spot') s = { ...s, spot: 'off' in op ? null : { x: op.x, y: op.y, r: op.r } };
    else if (op.t === 'clear') s = { ...s, strokes: [], spot: null };
    else if (op.t === 'keep') s = { ...s, keep: op.on };
  }
  return s;
}

/**
 * The slide changed: strokes were drawn on the old slide, so they go (unless
 * the presenter chose to keep them). The spotlight stays: it points at a place
 * on screen, not at the slide's content. Returns the new state and the op to
 * send, or null when nothing changes.
 */
export function afterSlideChange(state: AnnotState): { state: AnnotState; op: AnnotOp | null } {
  if (state.keep || state.strokes.length === 0) return { state, op: null };
  return { state: { ...state, strokes: [] }, op: { t: 'clear' } };
}

/** A slide change clears strokes only; a `clear` op also drops the spotlight, so the wire op re-sends it. */
export function slideChangeOps(state: AnnotState): AnnotOp[] {
  const { op } = afterSlideChange(state);
  if (!op) return [];
  return state.spot ? [op, { t: 'spot', ...state.spot }] : [op];
}

/** The presentation stopped or the session ended: the ops that return everyone to a clean, Keep-off state (none when already there). */
export function resetOps(state: AnnotState): AnnotOp[] {
  const ops: AnnotOp[] = [];
  if (state.strokes.length || state.spot) ops.push({ t: 'clear' });
  if (state.keep) ops.push({ t: 'keep', on: false });
  return ops;
}
