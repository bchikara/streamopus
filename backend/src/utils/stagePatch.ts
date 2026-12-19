/**
 * Stage state as small changes (large meetings phase 2, docs/LARGE_MEETINGS.md
 * section 6 "signalling at 300+"). A meeting's stage state was sent whole to
 * every person on every hand raise and mute: O(people) bytes to each of
 * O(people) sockets. Now each socket gets the full state once, numbered, and
 * after that only the top-level fields that changed in its own copy (the
 * crew's or its guest projection), with the number it applies to. A client
 * whose number does not match asks for the whole state again, so a missed or
 * reordered change can never leave a wrong copy behind.
 *
 * Pure (no imports), with a twin on the client (frontend lib/studio/stagePatch.ts).
 * __checks__/stage-patch.check.ts proves apply(prev, diff(prev, next)) equals
 * next for every role's projection.
 */

export type StageLike = Record<string, unknown>;

/** Which copy a socket holds: the crew's whole state, or its own guest projection. */
export type StageCopy = 'crew' | 'guest';

/** Changed fields, and fields that went away (a field set to null is a change, not a removal). */
export interface StagePatch { set: StageLike; gone: string[] }

/** What travels on `stage-patch`. */
export interface StagePatchMessage {
  sessionId: string;
  /** The number of the copy this applies to. */
  base: string;
  /** The number of the copy after it. */
  rev: string;
  copy: StageCopy;
  patch: StagePatch;
}

/** Fields compared as JSON; `serverNow` always travels (clients correct their clock with it). */
const ALWAYS = new Set(['serverNow']);

const same = (a: unknown, b: unknown): boolean => a === b || JSON.stringify(a) === JSON.stringify(b);

/** What changed from `prev` to `next`; null when nothing but the clock changed. */
export function diffStage(prev: StageLike, next: StageLike): StagePatch | null {
  const set: StageLike = {};
  let changed = false;
  for (const k of Object.keys(next)) {
    if (ALWAYS.has(k)) { set[k] = next[k]; continue; }
    if (!(k in prev) || !same(prev[k], next[k])) { set[k] = next[k]; changed = true; }
  }
  const gone = Object.keys(prev).filter((k) => !(k in next));
  return changed || gone.length ? { set, gone } : null;
}

/** The copy after a patch. */
export function applyStagePatch<T extends StageLike>(prev: T, patch: StagePatch): T {
  const out: StageLike = { ...prev, ...patch.set };
  for (const k of patch.gone) delete out[k];
  return out as T;
}

/** The next copy number: a per-session counter with a per-process prefix, so two servers never collide. */
export function nextRev(prev: string | null, process: string): string {
  const n = prev ? Number(prev.split(':').pop()) : 0;
  return `${process}:${Number.isFinite(n) ? n + 1 : 1}`;
}
