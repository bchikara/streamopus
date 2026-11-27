/**
 * Viewer numbers of a live stream (tracker ana-live-viewers): the pure maths
 * behind the collector (services/viewers/collector.ts) and the recap on the
 * session page. A reading is one concurrent-viewer count of one destination
 * at one moment; the collector takes one about every 30 s while live.
 *
 * - average: the mean of the readings (they are evenly spaced);
 * - peak: the highest reading, taken from the full-detail readings before
 *   they are thinned, so the recap never under-reports it;
 * - watch time: viewers x time between readings, each gap capped so a pause
 *   in sampling (a restart) is not counted as everyone watching through it.
 *   It is an estimate on every source, and the recap says so;
 * - after the stream the readings are thinned to at most MAX_POINTS per
 *   destination (bucket means) for the small line chart.
 */

export const SAMPLE_MS = 30_000;
/** Points kept per destination after the stream (a 4 h stream sampled every 30 s has 480). */
export const MAX_POINTS = 120;
/** A gap longer than this between readings counts as this long for watch time. */
export const MAX_GAP_MS = 2 * SAMPLE_MS;

export interface Reading { /** ms since the stream started */ at: number; n: number }

export type DestStatus =
  /** Readings are coming in. */
  | 'counting'
  /** The platform can report viewers, but no account for it is connected to Cue. */
  | 'not-connected'
  /** YouTube: reading viewers would eat into today's upload budget, so it waits. */
  | 'quota'
  /** A custom RTMP server, or a platform with no viewer API: nothing to read. */
  | 'unsupported'
  /** The last reading failed; the next one tries again. */
  | 'error';

export interface ViewerSummary {
  avg: number | null;
  peak: number | null;
  /** When the peak was, in ms since the start. */
  peakAt: number | null;
  /** Seconds watched, summed over viewers (estimate). */
  watchSec: number | null;
  /** Distinct viewers, only where Cue can tell people apart (its own watch page). */
  unique: number | null;
}

const EMPTY: ViewerSummary = { avg: null, peak: null, peakAt: null, watchSec: null, unique: null };

const clean = (rs: readonly Reading[]): Reading[] =>
  rs.filter((r) => Number.isFinite(r.at) && Number.isFinite(r.n) && r.n >= 0).slice().sort((a, b) => a.at - b.at);

/** Watch seconds: each reading holds until the next one (or the end), gaps capped. */
export function watchSeconds(readings: readonly Reading[], endAt: number): number {
  const rs = clean(readings);
  let ms = 0;
  rs.forEach((r, i) => {
    const next = i + 1 < rs.length ? rs[i + 1].at : Math.max(r.at, endAt);
    ms += r.n * Math.min(MAX_GAP_MS, Math.max(0, next - r.at));
  });
  return Math.round(ms / 1000);
}

export function summarize(readings: readonly Reading[], endAt: number, unique: number | null = null): ViewerSummary {
  const rs = clean(readings);
  if (!rs.length) return { ...EMPTY, unique };
  let peak = rs[0];
  for (const r of rs) if (r.n > peak.n) peak = r;
  const avg = rs.reduce((s, r) => s + r.n, 0) / rs.length;
  return { avg: Math.round(avg * 10) / 10, peak: peak.n, peakAt: peak.at, watchSec: watchSeconds(rs, endAt), unique };
}

/** At most `max` points: readings grouped into equal time buckets, each the mean of its readings. */
export function downsample(readings: readonly Reading[], max = MAX_POINTS): Reading[] {
  const rs = clean(readings);
  if (rs.length <= max) return rs;
  const start = rs[0].at;
  const span = Math.max(1, rs[rs.length - 1].at - start);
  const buckets: Reading[][] = Array.from({ length: max }, () => []);
  for (const r of rs) buckets[Math.min(max - 1, Math.floor(((r.at - start) / span) * max))].push(r);
  return buckets.filter((b) => b.length).map((b) => ({
    at: Math.round(b.reduce((s, r) => s + r.at, 0) / b.length),
    n: Math.round((b.reduce((s, r) => s + r.n, 0) / b.length) * 10) / 10,
  }));
}

export interface LiveDest { key: string; label: string; status: DestStatus; n: number | null }

/** The studio's one number: the sum of what is known right now, or null when nothing is. */
export function liveTotal(dests: readonly LiveDest[]): number | null {
  const known = dests.filter((d) => d.status === 'counting' && typeof d.n === 'number');
  return known.length ? known.reduce((s, d) => s + (d.n ?? 0), 0) : null;
}

/** The destination key for a platform name from services/liveView.ts platformOf ('YouTube' -> 'youtube'). */
export const destKey = (platform: string): string => platform.toLowerCase().replace(/[^a-z0-9]+/g, '-') || 'custom';

export const CUE_WATCH = 'cue-watch';
export const CUE_TEST = 'cue-test';
