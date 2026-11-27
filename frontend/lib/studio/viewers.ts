/**
 * Viewer numbers (backend services/viewers, tracker ana-live-viewers): the
 * studio's live count pushed as `viewers`, and the per-stream recap on the
 * session page. Parsing, words and the recap chart's path; pure.
 */

export type ViewerStatus = 'counting' | 'not-connected' | 'quota' | 'unsupported' | 'error';

export interface LiveViewerDest { key: string; label: string; status: ViewerStatus; n: number | null }
export interface LiveViewers { sessionId: string; live: boolean; total: number | null; dests: LiveViewerDest[] }

export interface ViewerPoint { at: number; n: number }
export interface ViewerSummary { avg: number | null; peak: number | null; peakAt: number | null; watchSec: number | null; unique: number | null }
export interface RecapDest { key: string; label: string; status: ViewerStatus; summary: ViewerSummary; points: ViewerPoint[] }
export interface ViewerRecap { startedAt: string; endedAt: string | null; live: boolean; dests: RecapDest[] }

const STATUSES: readonly ViewerStatus[] = ['counting', 'not-connected', 'quota', 'unsupported', 'error'];

const rec = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' ? (v as Record<string, unknown>) : {});
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const str = (v: unknown): string => (typeof v === 'string' ? v : '');
const status = (v: unknown): ViewerStatus => (STATUSES.includes(v as ViewerStatus) ? (v as ViewerStatus) : 'unsupported');

export function parseLiveViewers(raw: unknown): LiveViewers | null {
  const r = rec(raw);
  const sessionId = str(r.sessionId);
  if (!sessionId) return null;
  const dests = (Array.isArray(r.dests) ? r.dests : []).map(rec).filter((d) => str(d.key))
    .map((d) => ({ key: str(d.key), label: str(d.label) || str(d.key), status: status(d.status), n: num(d.n) }));
  return { sessionId, live: r.live === true, total: num(r.total), dests };
}

function parsePoints(v: unknown): ViewerPoint[] {
  return (Array.isArray(v) ? v : []).map(rec).flatMap((p) => {
    const at = num(p.at);
    const n = num(p.n);
    return at !== null && n !== null && n >= 0 ? [{ at, n }] : [];
  });
}

export function parseRecaps(raw: unknown): ViewerRecap[] {
  return (Array.isArray(raw) ? raw : []).map(rec).filter((r) => str(r.startedAt)).map((r) => ({
    startedAt: str(r.startedAt),
    endedAt: str(r.endedAt) || null,
    live: r.live === true,
    dests: (Array.isArray(r.dests) ? r.dests : []).map(rec).filter((d) => str(d.key)).map((d) => {
      const s = rec(d.summary);
      return {
        key: str(d.key), label: str(d.label) || str(d.key), status: status(d.status), points: parsePoints(d.points),
        summary: { avg: num(s.avg), peak: num(s.peak), peakAt: num(s.peakAt), watchSec: num(s.watchSec), unique: num(s.unique) },
      };
    }),
  }));
}

/** "1 watching", "1.2K watching". */
export function watchingText(n: number): string {
  const short = n >= 10_000 ? `${Math.round(n / 1000)}K` : n >= 1000 ? `${(n / 1000).toFixed(1).replace(/\.0$/, '')}K` : String(Math.round(n));
  return `${short} watching`;
}

/** Why a destination has no numbers, in plain words. */
export const STATUS_TEXT: Record<ViewerStatus, string> = {
  counting: '',
  'not-connected': 'Connect the account in Settings to see its viewers.',
  quota: 'Paused to keep YouTube upload room for today.',
  unsupported: 'This server does not report viewers.',
  error: 'The count could not be read.',
};

/** Watch time in words: "about 3 h 20 min", "about 45 min", "under a minute". */
export function watchTimeText(sec: number): string {
  if (sec < 60) return 'under a minute';
  const m = Math.round(sec / 60);
  return m >= 60 ? `about ${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ''}` : `about ${m} min`;
}

/** A number for a stat: one decimal under 10, whole otherwise. */
export const statNumber = (n: number): string => (n < 10 && !Number.isInteger(n) ? n.toFixed(1) : String(Math.round(n)));

/**
 * The line of a small chart: SVG path in a w x h box, x by time from 0 to
 * `spanMs`, y from 0 to the peak (top). Empty when there is nothing to draw.
 */
export function linePath(points: readonly ViewerPoint[], spanMs: number, w: number, h: number): string {
  if (!points.length) return '';
  const peak = Math.max(1, ...points.map((p) => p.n));
  const span = Math.max(1, spanMs);
  const xy = points.map((p) => [Math.min(w, (p.at / span) * w), h - (p.n / peak) * h] as const);
  if (xy.length === 1) return `M0 ${xy[0][1].toFixed(1)} H${w}`;
  return xy.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(1)} ${y.toFixed(1)}`).join(' ');
}
