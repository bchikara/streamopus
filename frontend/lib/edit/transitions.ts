/**
 * Transitions between clips (EditDoc.transitions): what is stored, how it is
 * cleaned, and where each one lands in the edit. Pure. TWIN of
 * backend/src/utils/editTransitions.ts (the export places every transition with
 * it): keep the two the same, line for line below this comment;
 * backend/src/utils/__checks__/edit-transitions.check.ts compares them.
 *
 * Research (docs/editor/EDITOR_GAPS_RESEARCH.md 2.4 and the 2026-11-23 round):
 * the set is iMovie for iOS's (cross dissolve, slide, wipe, fade through black
 * or white), which is also the core of Descript's and Clipchamp's lists; 0.5 s
 * is iMovie's default and 2 s its longest; one default and "apply to all" are
 * what Descript users asked for and got.
 *
 * Where the extra picture comes from (iMovie, Final Cut, Premiere): a
 * transition sits on the cut, half before it and half after, and the edit
 * stays as long as it was. A dissolve, push or wipe shows both clips at once,
 * so the clip that ends keeps playing past its end for half the transition and
 * the next one starts half a transition early: that footage is the part just
 * outside each clip, which the user cut. The editor says so, and `hold` keeps
 * it from ever being shown: the clip's edge frame holds instead (Premiere's
 * "repeated frames"). Where the source has no more footage (a file's first or
 * last frame) the edge frame holds the same way. A dip to black or white
 * needs nothing extra: the first clip fades out, then the next fades in.
 * A transition is never longer than either clip next to it, so two on one
 * clip cannot overlap.
 */

import { continues, editedLength, entryOf, exitOf, isTimed } from './clipTime';

export const TRANSITION_KINDS = ['dissolve', 'black', 'white', 'push', 'wipe'] as const;
export type TransitionKind = (typeof TRANSITION_KINDS)[number];
/** Into the clip `clip` from the one before it; `dur` seconds in all; `hold`: never show cut footage. */
export interface EditTransition { clip: string; kind: TransitionKind; dur: number; hold?: boolean }
export interface TransitionLook { kind: TransitionKind; dur: number }

export const TRANSITION_DEFAULT: TransitionLook = { kind: 'dissolve', dur: 0.5 };
export const MIN_TRANSITION_SEC = 0.1;
export const MAX_TRANSITION_SEC = 2;
const FPS = 30;
const EPS = 0.0005;

/** True for the kinds that show both clips at once (and so need footage past the cut). */
export const showsBoth = (kind: TransitionKind): boolean => kind !== 'black' && kind !== 'white';

type Raw = Record<string, unknown>;
const isObject = (v: unknown): v is Raw => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
const round3 = (n: number) => Math.round(n * 1000) / 1000;

export function sanitizeLook(raw: unknown): TransitionLook | undefined {
  if (!isObject(raw) || !TRANSITION_KINDS.includes(raw.kind as TransitionKind)) return undefined;
  const dur = typeof raw.dur === 'number' && Number.isFinite(raw.dur) ? raw.dur : TRANSITION_DEFAULT.dur;
  return { kind: raw.kind as TransitionKind, dur: round3(Math.min(MAX_TRANSITION_SEC, Math.max(MIN_TRANSITION_SEC, dur))) };
}

/**
 * The transitions worth keeping: one per clip, never into the first clip (nothing comes before it), only into clips
 * the edit has, with a known kind and a length held to 0.1-2 s. The length a clip can really give is decided where
 * the transition is placed (placeTransitions), so trimming a clip shorter and back keeps what the user chose.
 */
export function sanitizeTransitions(raw: unknown, clips: ReadonlyArray<{ id: string }>): EditTransition[] {
  if (!Array.isArray(raw)) return [];
  const allowed = new Set(clips.slice(1).map((c) => c.id));
  const out: EditTransition[] = [];
  for (const item of raw.slice(0, 4 * clips.length + 16)) {
    if (!isObject(item) || typeof item.clip !== 'string' || !allowed.has(item.clip) || out.some((t) => t.clip === item.clip)) continue;
    const look = sanitizeLook(item);
    if (!look) continue;
    out.push({ clip: item.clip, ...look, ...(item.hold === true ? { hold: true } : {}) });
  }
  return out;
}

export interface Range { at: number; end: number }
/** A clip with its timing (clipTime.ts): speed, reverse and freeze frames change where its cut lands and what each side shows. */
export interface Clip { id: string; start: number; end: number; speed?: number; reverse?: boolean; hold?: number }

/**
 * One transition where it plays. `at` is the cut in EDITED seconds, `half` half its length (whole frames at 30 fps,
 * `halfFrames` of them; 0 when the clips are too short for even one frame each side, so it plays as a plain cut).
 * Side A is the clip that ends (`aEnd` in SOURCE seconds), side B the one that starts (`bStart`). Side A may show
 * up to `aLimit` and side B from `bLimit`; past those the edge frame holds. `requested` is the length asked for.
 */
export interface PlacedTransition {
  clip: string; index: number; kind: TransitionKind; at: number; half: number; halfFrames: number;
  aEnd: number; bStart: number; aLimit: number; bLimit: number; requested: number;
  /** Shorter than asked because a clip next to it is short. */ clipped: boolean;
  /** Seconds of cut footage shown on each side (0 for dips and with `hold`). */ spareA: number; spareB: number;
  /** Seconds the edge frame holds on each side, where there was no footage to show (or `hold`). */ heldA: number; heldB: number;
}

function rangeOf(ranges: ReadonlyArray<Range>, t: number): Range {
  let hit = ranges[0] ?? { at: 0, end: t };
  for (const r of ranges) if (r.at <= t + EPS && r.at >= hit.at) hit = r;
  return hit;
}

/** Every transition of the edit that sits on a real cut, in order. `ranges`: the stretch of the source axis each source covers. */
export function placeTransitions(doc: { clips: ReadonlyArray<Clip>; transitions?: ReadonlyArray<EditTransition> }, ranges: ReadonlyArray<Range>, fps: number = FPS): PlacedTransition[] {
  if (!doc.transitions?.length) return [];
  const byClip = new Map(doc.transitions.map((t) => [t.clip, t]));
  const out: PlacedTransition[] = [];
  let at = doc.clips[0] ? editedLength(doc.clips[0]) : 0;
  for (let i = 1; i < doc.clips.length; i++) {
    const a = doc.clips[i - 1];
    const b = doc.clips[i];
    const t = byClip.get(b.id);
    // Clips that play straight through are no cut, so no transition (clipTime.ts continues).
    if (t && !continues(a, b)) out.push(place(t, i, at, a, b, ranges, fps));
    at += editedLength(b);
  }
  return out;
}

function place(t: EditTransition, index: number, at: number, a: Clip, b: Clip, ranges: ReadonlyArray<Range>, fps: number): PlacedTransition {
  const room = Math.min(editedLength(a), editedLength(b)) / 2;
  // Whole frames each side: the nearest to what was asked, never more than half the shorter clip.
  const halfFrames = Math.max(0, Math.min(Math.round((t.dur / 2) * fps), Math.floor(room * fps + 1e-6)));
  const half = halfFrames / fps;
  const both = showsBoth(t.kind);
  // Side A ends on its exit moment and side B starts on its entry moment (a reversed clip ends on its start). A clip
  // played at another speed, reversed or frozen shows no footage past its edge: its edge frame holds, as with `hold`.
  const aEnd = exitOf(a);
  const bStart = entryOf(b);
  const aLimit = both && !t.hold && !isTimed(a) ? rangeOf(ranges, a.start).end : aEnd;
  const bLimit = both && !t.hold && !isTimed(b) ? rangeOf(ranges, b.start).at : bStart;
  const spareA = both ? Math.max(0, Math.min(half, aLimit - aEnd)) : 0;
  const spareB = both ? Math.max(0, Math.min(half, bStart - bLimit)) : 0;
  return {
    clip: b.id, index, kind: t.kind, at: round3(at), half, halfFrames, aEnd, bStart, aLimit, bLimit,
    requested: t.dur, clipped: room < t.dur / 2 - EPS,
    spareA: round3(spareA), spareB: round3(spareB), heldA: both ? round3(half - spareA) : 0, heldB: both ? round3(half - spareB) : 0,
  };
}

/**
 * How a transition looks `k` frames into its window (0 .. 2 * halfFrames - 1), the same in the preview and the
 * export. `mix`: how much of side B shows (dissolve weight, how far a push or wipe has gone), (time into the
 * window) / (its length), which is ffmpeg xfade's progress; `level`: for a dip, how much picture is left,
 * |time from the cut| / half, which is ffmpeg fade's per-frame factor.
 */
export function transitionAt(halfFrames: number, k: number): { mix: number; level: number } {
  const n = Math.max(1, halfFrames);
  return { mix: Math.min(1, Math.max(0, k / (2 * n))), level: Math.min(1, Math.abs(k - n) / n) };
}

/** The same for a moment in EDITED seconds (the preview's clock), measured from the cut. */
export function transitionAtTime(p: Pick<PlacedTransition, 'at' | 'half'>, t: number): { mix: number; level: number } {
  const h = Math.max(1 / FPS, p.half);
  return { mix: Math.min(1, Math.max(0, (t - (p.at - h)) / (2 * h))), level: Math.min(1, Math.abs(t - p.at) / h) };
}

/** Equal-power gains for sound under a dissolve, push or wipe at `mix` (0..1); under a dip, each side's level. */
export function transitionGains(kind: TransitionKind, mix: number, level: number, beforeCut: boolean): { a: number; b: number } {
  if (!showsBoth(kind)) return beforeCut ? { a: level, b: 0 } : { a: 0, b: level };
  const angle = Math.min(1, Math.max(0, mix)) * (Math.PI / 2);
  return { a: Math.cos(angle), b: Math.sin(angle) };
}
