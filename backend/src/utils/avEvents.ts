/**
 * Moments a take's sound or picture points at (utils/avDetect.ts finds them,
 * utils/clipAvScore.ts turns them into points and reasons on a clip).
 *
 * Shared shapes and small number helpers, pure.
 */

export const AV_KINDS = ['laughter', 'applause', 'loud', 'lively', 'fastTalk', 'gesture', 'motion'] as const;
export type AvKind = typeof AV_KINDS[number];

export interface AvEvent {
  kind: AvKind;
  /** Seconds from the start of the take. */
  startSec: number;
  endSec: number;
  /** 0..1, how clear the signal was. */
  strength: number;
  /** How many people's own tracks showed it at once (absent: one, or a mix). */
  people?: number;
}

export const clamp01 = (n: number): number => (n < 0 ? 0 : n > 1 ? 1 : n);
export const round3 = (n: number): number => Math.round(n * 1000) / 1000;

/** The p-th percentile (0..1) of the values, by sorting a copy. NaN for none. */
export function percentile(values: ArrayLike<number>, p: number): number {
  if (values.length === 0) return NaN;
  const sorted = Array.from(values).sort((a, b) => a - b);
  const at = Math.min(sorted.length - 1, Math.max(0, Math.round(p * (sorted.length - 1))));
  return sorted[at];
}

export function mean(values: ArrayLike<number>): number {
  if (values.length === 0) return 0;
  let s = 0;
  for (let i = 0; i < values.length; i++) s += values[i];
  return s / values.length;
}

/**
 * Runs of `true` at least `minRun` long, as [first, last] indexes. Gaps of
 * up to `bridge` falses inside a run are closed over.
 */
export function runs(flags: boolean[], minRun: number, bridge = 0): Array<[number, number]> {
  const out: Array<[number, number]> = [];
  let start = -1;
  let last = -1;
  for (let i = 0; i <= flags.length; i++) {
    const on = i < flags.length && flags[i];
    if (on) {
      if (start < 0) start = i;
      else if (i - last - 1 > bridge) {
        if (last - start + 1 >= minRun) out.push([start, last]);
        start = i;
      }
      last = i;
    }
  }
  if (start >= 0 && last - start + 1 >= minRun) out.push([start, last]);
  return out;
}

/**
 * One event per moment: events of one kind that overlap or sit within
 * `gapSec` of each other become one, holding the strongest strength and the
 * most people (shareAcrossPeople counts them first).
 */
export function mergeEvents(events: AvEvent[], gapSec = 1): AvEvent[] {
  const out: AvEvent[] = [];
  const byKind = new Map<AvKind, AvEvent[]>();
  for (const e of events) byKind.set(e.kind, [...(byKind.get(e.kind) ?? []), e]);
  for (const [, list] of byKind) {
    const sorted = [...list].sort((a, b) => a.startSec - b.startSec);
    let cur: AvEvent | null = null;
    for (const e of sorted) {
      if (cur && e.startSec <= cur.endSec + gapSec) {
        cur.endSec = Math.max(cur.endSec, e.endSec);
        cur.strength = Math.max(cur.strength, e.strength);
        const people = Math.max(cur.people ?? 1, e.people ?? 1);
        if (people > 1) cur.people = people;
        continue;
      }
      if (cur) out.push(cur);
      cur = { ...e };
    }
    if (cur) out.push(cur);
  }
  return out.sort((a, b) => a.startSec - b.startSec || a.kind.localeCompare(b.kind));
}

/** Overlapping events of one kind from several people's tracks: how many tracks each moment was on, strength lifted 0.15 per extra person. */
export function shareAcrossPeople(perTrack: AvEvent[][]): AvEvent[] {
  const all = perTrack.flatMap((list, track) => list.map((e) => ({ e, track })));
  const shared: AvEvent[] = [];
  for (const { e, track } of all) {
    const others = new Set<number>();
    for (const o of all) {
      if (o.track !== track && o.e.kind === e.kind && o.e.startSec < e.endSec && o.e.endSec > e.startSec) others.add(o.track);
    }
    const people = 1 + others.size;
    shared.push({ ...e, strength: round3(clamp01(e.strength + 0.15 * (people - 1))), ...(people > 1 ? { people } : {}) });
  }
  return shared;
}
