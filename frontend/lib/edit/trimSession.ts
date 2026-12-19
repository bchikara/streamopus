/**
 * The precision trimmer's state, pure: what is being trimmed (a cut rolled, an edge rippled, a clip slipped or slid),
 * the document it started from and how far it has gone. Every step is worked out again from the start document, so
 * many frame steps and a drag are one change: one undo step when it is kept, nothing at all when it is given up.
 * Also the two frames the preview shows side by side while trimming (Final Cut's two-up, Premiere's Trim Monitor,
 * iMovie's precision editor): the outgoing and the incoming frame at the cut, or a slipped clip's first and last frame.
 * Checked by lib/edit/__checks__/trim.check.mjs.
 */

import { sourceAt } from './clipTime';
import { clipLength, FRAME_SEC, spans, spoken, type ClipEdge, type EditDoc, type Span } from './doc';
import { rippleEdge, rollCut, slideClip, slipClip, type Trimmed } from './trim';

export type TrimTarget =
  | { kind: 'roll'; /** The clip after the cut. */ index: number }
  | { kind: 'ripple'; id: string; side: ClipEdge }
  | { kind: 'slip'; id: string }
  | { kind: 'slide'; id: string };

/** `delta`: EDITED seconds the cut, edge or clip moved (positive: later); for a slip, SOURCE seconds (positive: later footage). */
export interface TrimSession { target: TrimTarget; base: EditDoc; delta: number }

const EPS = 0.0005;

export const openSession = (base: EditDoc, target: TrimTarget): TrimSession => ({ target, base, delta: 0 });

function applied(s: TrimSession, delta: number, duration: number): Trimmed | null {
  const { target: g, base } = s;
  if (g.kind === 'roll') return rollCut(base, g.index, delta, duration);
  if (g.kind === 'slip') return slipClip(base, g.id, delta, duration);
  if (g.kind === 'slide') return slideClip(base, g.id, delta, duration);
  return rippleEdge(base, g.id, g.side, delta, duration);
}

/** The session moved to `delta` from where it started, held to what the clips allow. */
export function setSessionDelta(s: TrimSession, delta: number, duration: number): TrimSession {
  const r = applied(s, delta, duration);
  return { ...s, delta: r ? r.moved : 0 };
}

/** `frames` more frames (negative: earlier). */
export const stepSession = (s: TrimSession, frames: number, duration: number): TrimSession => setSessionDelta(s, s.delta + frames * FRAME_SEC, duration);

/** The document the session shows now; null when it has not moved. */
export function sessionDoc(s: TrimSession, duration: number): EditDoc | null {
  if (Math.abs(s.delta) < EPS) return null;
  return applied(s, s.delta, duration)?.doc ?? null;
}

export interface TrimFrame { /** SOURCE moment shown. */ source: number; /** EDITED time of that frame. */ edited: number; label: string }
export interface TrimFrames { a: TrimFrame | null; b: TrimFrame | null; /** EDITED time of the cut or the clip's start. */ at: number }

const firstOf = (sp: Span, label: string): TrimFrame => ({ source: sourceAt(sp.clip, 0), edited: sp.from, label });
const lastOf = (sp: Span, label: string): TrimFrame => {
  const off = Math.max(0, clipLength(sp.clip) - FRAME_SEC);
  return { source: sourceAt(sp.clip, off), edited: sp.from + off, label };
};

/** The two frames to show side by side for the session as it is now. */
export function framesOf(s: TrimSession, duration: number): TrimFrames {
  const doc = sessionDoc(s, duration) ?? s.base;
  const all = spans(doc);
  const g = s.target;
  if (g.kind === 'roll') {
    const a = all[g.index - 1];
    const b = all[g.index];
    return { a: a ? lastOf(a, 'Outgoing') : null, b: b ? firstOf(b, 'Incoming') : null, at: b?.from ?? 0 };
  }
  const i = all.findIndex((x) => x.clip.id === g.id);
  const me = all[i];
  if (!me) return { a: null, b: null, at: 0 };
  const prev = all[i - 1];
  const next = all[i + 1];
  if (g.kind === 'slip') return { a: firstOf(me, 'First frame'), b: lastOf(me, 'Last frame'), at: me.from };
  if (g.kind === 'slide') return { a: prev ? lastOf(prev, 'Before it') : null, b: next ? firstOf(next, 'After it') : null, at: me.from };
  if (g.side === 'start') return { a: prev ? lastOf(prev, 'Outgoing') : null, b: firstOf(me, 'New first frame'), at: me.from };
  return { a: lastOf(me, 'New last frame'), b: next ? firstOf(next, 'Incoming') : null, at: me.to };
}

/** The undo step's name. */
export function labelOf(s: TrimSession): string {
  const d = Math.abs(s.delta);
  const later = s.delta > 0;
  const g = s.target;
  if (g.kind === 'roll') return `Rolled a cut ${spoken(d)} ${later ? 'later' : 'earlier'}`;
  if (g.kind === 'slip') return `Slipped a clip ${spoken(d)} ${later ? 'later' : 'earlier'} in its source`;
  if (g.kind === 'slide') return `Slid a clip ${spoken(d)} ${later ? 'later' : 'earlier'}`;
  return (g.side === 'start') === later ? `Trimmed ${spoken(d)}` : `Extended ${spoken(d)}`;
}

/** What the mode hint calls each kind, and what it keeps. */
export const MODE_NAMES: Record<TrimTarget['kind'], { name: string; keeps: string }> = {
  roll: { name: 'Roll', keeps: 'Moves the cut. The edit keeps its length.' },
  ripple: { name: 'Ripple trim', keeps: 'Moves one edge. Everything after moves with it.' },
  slip: { name: 'Slip', keeps: 'Shows another part of the footage. Place and length stay.' },
  slide: { name: 'Slide', keeps: 'Moves the clip between its neighbours. The edit keeps its length.' },
};
