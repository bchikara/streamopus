/**
 * Things added to an edit (layout sections, overlays) are anchored to SOURCE
 * time, so they stay on the words and pictures they were put on when cuts are
 * made earlier in the edit (the documented complaint about Riverside: overlays
 * "do not stick" when cuts are made upstream; docs/editor/EDITOR_RESEARCH.txt
 * section 5). These are the mappings between a SOURCE span and the stretches
 * of EDITED time where it is seen.
 * Checked by lib/edit/__checks__/compose.check.mjs.
 */

import { spans, type EditDoc } from './doc';
import { isFreeze, pieceOf, sourceAt, sourceSpan } from './clipTime';

const EPS = 0.0005;

/** A stretch of EDITED time. */
export interface Piece { from: number; to: number }
/** A stretch of SOURCE time. */
export interface Range { start: number; end: number }

/**
 * Where a SOURCE span is seen in the edit: one piece per kept clip it touches,
 * joined where they meet in edited time. A cut inside the span makes it
 * shorter; a cut over all of it leaves nothing (it is hidden, not lost).
 */
export function pieces(doc: EditDoc, start: number, end: number): Piece[] {
  const out: Piece[] = [];
  for (const s of spans(doc)) {
    // The clip's speed and direction counted in; a freeze frame of a moment inside the span shows it while it holds.
    const inClip = pieceOf(s.clip, start, end);
    if (!inClip) continue;
    const piece = { from: s.from + inClip.from, to: s.from + inClip.to };
    const last = out[out.length - 1];
    if (last && Math.abs(last.to - piece.from) <= EPS) last.to = piece.to; else out.push(piece);
  }
  return out;
}

/** How long a SOURCE span is seen for, in all. */
export const seenLength = (doc: EditDoc, start: number, end: number) => pieces(doc, start, end).reduce((sum, p) => sum + (p.to - p.from), 0);

/** The SOURCE time an END edge sits at when dropped on an edited time: a boundary belongs to the clip that ends there. */
export function sourceEndAt(doc: EditDoc, edited: number): number {
  const all = spans(doc);
  if (all.length === 0) return 0;
  const t = Math.min(all[all.length - 1].to, Math.max(0, edited));
  const hit = all.find((s) => t <= s.to + EPS && t > s.from + EPS) ?? all[0];
  return sourceAt(hit.clip, t - hit.from);
}

/**
 * The SOURCE spans under a stretch of EDITED time. Clips that follow each
 * other in the take give one span that also covers what was cut between them,
 * so bringing the cut back does not leave a hole in what was applied.
 */
export function sourceRanges(doc: EditDoc, from: number, to: number): Range[] {
  const a = Math.min(from, to);
  const b = Math.max(from, to);
  const out: Range[] = [];
  for (const s of spans(doc)) {
    if (s.to <= a + EPS || s.from >= b - EPS || isFreeze(s.clip)) continue;
    const range = sourceSpan(s.clip, Math.max(0, a - s.from), Math.min(s.to, b) - s.from);
    const last = out[out.length - 1];
    if (last && range.start >= last.end - EPS) last.end = range.end; else out.push(range);
  }
  return out;
}
