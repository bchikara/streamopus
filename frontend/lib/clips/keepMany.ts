/**
 * Keep all / Keep top N on a session's moments (tracker ux-bulk-quick-wins),
 * and the kept set carried into Drip clips. Pure rules, checked by
 * lib/clips/__checks__/keep-many.check.mjs.
 */

/** One Keep is one cut; the server allows 60 heavy jobs an hour, so one bulk Keep stays well under it. */
export const KEEP_MAX = 20;
export const TOP_CHOICES = [3, 5, 10] as const;

export interface Keepable { id: string; status: string; kind?: 'audiogram' }

/** Waiting for a decision and a cut of the picture (audiograms are made one at a time, on purpose). */
export const canKeep = (m: Keepable): boolean => m.status === 'suggested' && m.kind !== 'audiogram';

/**
 * The moments a bulk Keep cuts, in the order given (pass them sorted by
 * score, best first): the first `n` still waiting, or all of them ('all'),
 * never more than KEEP_MAX.
 */
export function pickToKeep(sorted: ReadonlyArray<Keepable>, n: number | 'all'): string[] {
  const waiting = sorted.filter(canKeep).map((m) => m.id);
  const want = n === 'all' ? waiting.length : Math.max(0, Math.floor(n));
  return waiting.slice(0, Math.min(want, KEEP_MAX));
}

export interface KeptState { ready: string[]; cutting: number; failed: number }

/** Where the kept moments are: cut and ready to drip, still cutting, or failed to cut. */
export function keptState(kept: ReadonlyArray<string>, all: ReadonlyArray<Keepable>): KeptState {
  const byId = new Map(all.map((m) => [m.id, m.status]));
  const out: KeptState = { ready: [], cutting: 0, failed: 0 };
  for (const id of kept) {
    const s = byId.get(id);
    if (s === 'ready') out.ready.push(id);
    else if (s === 'rendering' || s === 'queued') out.cutting++;
    else if (s === 'error') out.failed++;
  }
  return out;
}

/** The line under the bulk bar once something is kept. */
export function keptLine(s: KeptState): string {
  const n = s.ready.length + s.cutting;
  if (!n && !s.failed) return '';
  const parts = [`${n} kept`];
  if (s.cutting) parts.push(`${s.cutting} still cutting`);
  if (s.failed) parts.push(`${s.failed} could not be cut`);
  return `${parts.join(', ')}.`;
}

/** The Drip dialog's list with the carried clips ticked and listed first, in their kept order. */
export function preselected<T extends { id: string }>(clips: ReadonlyArray<T>, carry: ReadonlyArray<string>): { list: T[]; picked: string[] } {
  const have = new Set(clips.map((c) => c.id));
  const picked = carry.filter((id, i) => have.has(id) && carry.indexOf(id) === i);
  const rank = new Map(picked.map((id, i) => [id, i]));
  const list = [...clips].sort((a, b) => (rank.get(a.id) ?? Infinity) - (rank.get(b.id) ?? Infinity));
  return { list, picked };
}
