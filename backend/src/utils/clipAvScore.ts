import { AV_KINDS, type AvEvent, type AvKind } from './avEvents';

/**
 * How sound and picture moments (utils/avDetect, avMotion, avTalk) lift a
 * clip candidate's 0-100 score, and the plain reasons shown on it.
 *
 * Each kind of moment is worth up to its weight in points, times how clear
 * the strongest such moment in the window was. Only the best moment of each
 * kind counts (three laughs are not three times as good as one), and all of
 * them together add at most AV_CAP, so the transcript still decides most of
 * the ranking. A moment counts for a window when its middle is inside it, or
 * just after its end: a laugh right after the last word is the reaction to
 * that clip.
 *
 * Weights are configurable (env CLIP_AV_WEIGHTS, JSON of points per kind);
 * a weight of 0 turns that kind off.
 *
 * Pure.
 */

export type AvWeights = Record<AvKind, number>;

export const DEFAULT_AV_WEIGHTS: AvWeights = {
  laughter: 14,
  applause: 10,
  loud: 8,
  lively: 8,
  gesture: 6,
  motion: 5,
  fastTalk: 4,
};

export const AV_CAP = 30;
const MAX_WEIGHT = 50;
/** A moment this far past the window's end still counts for it (the reaction). */
const AFTER_SEC = 1.5;
const BEFORE_SEC = 0.5;

export const AV_LABELS: Record<AvKind, string> = {
  laughter: 'laughter',
  applause: 'applause',
  loud: 'loud moment',
  lively: 'lively exchange',
  gesture: 'animated speaker',
  motion: 'lots of movement',
  fastTalk: 'fast talking',
};

/** The defaults with any valid overrides from a JSON object of points per kind; bad input keeps the defaults. */
export function parseAvWeights(raw: string | undefined): AvWeights {
  const out: AvWeights = { ...DEFAULT_AV_WEIGHTS };
  if (!raw || !raw.trim()) return out;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return out;
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return out;
  for (const k of AV_KINDS) {
    const v = (parsed as Record<string, unknown>)[k];
    if (typeof v === 'number' && Number.isFinite(v) && v >= 0) out[k] = Math.min(MAX_WEIGHT, v);
  }
  return out;
}

export interface AvHit {
  /** Points added to the score, at most AV_CAP. */
  boost: number;
  /** Points per kind before the cap, only kinds that scored. */
  parts: Partial<Record<AvKind, number>>;
}

function countsFor(e: AvEvent, startSec: number, endSec: number): boolean {
  const mid = (e.startSec + e.endSec) / 2;
  return mid >= startSec - BEFORE_SEC && mid <= endSec + AFTER_SEC;
}

/** What the moments in [startSec, endSec] add to a window. */
export function avHit(startSec: number, endSec: number, events: AvEvent[], weights: AvWeights = DEFAULT_AV_WEIGHTS): AvHit {
  const best = new Map<AvKind, number>();
  for (const e of events) {
    if (!countsFor(e, startSec, endSec)) continue;
    best.set(e.kind, Math.max(best.get(e.kind) ?? 0, e.strength));
  }
  const parts: Partial<Record<AvKind, number>> = {};
  let total = 0;
  for (const k of AV_KINDS) {
    const pts = Math.round((best.get(k) ?? 0) * weights[k]);
    if (pts <= 0) continue;
    parts[k] = pts;
    total += pts;
  }
  return { boost: Math.min(AV_CAP, total), parts };
}

export interface ReasonSignals {
  hookCount: number;
  questionCount: number;
  paceRatio: number;
  markBoost?: number;
  av?: Partial<Record<AvKind, number>>;
}

/**
 * Why a candidate was picked, strongest first, in words a person reads on
 * the card: the host's mark, then sound and picture moments by the points
 * they added, then what was said.
 */
export function reasonsFor(signals: ReasonSignals, hostMarked = false): string[] {
  const out: string[] = [];
  if (hostMarked) out.push('marked by host');
  const av = Object.entries(signals.av ?? {})
    .filter((e): e is [AvKind, number] => typeof e[1] === 'number' && e[1] > 0)
    .sort((a, b) => b[1] - a[1] || AV_KINDS.indexOf(a[0]) - AV_KINDS.indexOf(b[0]));
  for (const [k] of av) out.push(AV_LABELS[k]);
  if (signals.hookCount > 0) out.push('strong opening line');
  if (signals.questionCount > 0) out.push(signals.questionCount === 1 ? 'a question' : `${signals.questionCount} questions`);
  if (signals.paceRatio > 1.1 && !(signals.av?.fastTalk)) out.push('brisk delivery');
  return out;
}
