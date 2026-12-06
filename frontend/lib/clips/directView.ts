/**
 * Directed clipping, the pure part (backend POST /api/clips/direct and
 * /api/clips/selection): a server clip as a Library moment, clips grouped by
 * the run that found them (newest first), each group's title, the length
 * presets and the form's limits. References: Opus Clip ClipAnything (a prompt,
 * clip length chips, how many) and Riverside Magic Clips (number and duration
 * of clips, clip a transcript selection). Checked by
 * lib/clips/__checks__/direct.check.mjs.
 */

export interface DirectionLine { text: string; atSec: number }
/** Why a directed clip was picked: the lines that matched, the words, and the AI's one-line why. */
export interface ClipDirection {
  runId: string; prompt?: string; source: 'ai' | 'keyword' | 'selection';
  relevance?: number; lines: DirectionLine[]; terms: string[]; reason?: string;
}

/** The Library's moment shape (components/tape/library/data.ts Moment), the parts this file fills. */
export interface DirectedMoment {
  id: string; takeId: string; title: string; startSec: number; endSec: number; score: number | null; status: string;
  marked?: boolean; reasons?: string[]; kind?: 'audiogram'; files?: string[]; direction?: ClipDirection;
}

export interface Limits { minSec: number; maxSec: number; maxCount: number }
export interface Defaults { minSec: number; maxSec: number; count: number }
export type DirectAi = { state: 'ready' } | { state: 'not-set-up'; message: string };
export interface DirectOptions { ai: DirectAi; limits: Limits; defaults: Defaults }
export interface DirectRun { id: string; mode: 'ai' | 'keyword'; prompt: string; minSec: number; maxSec: number; count: number; note?: string }

export const FALLBACK_OPTIONS: DirectOptions = {
  ai: { state: 'ready' }, limits: { minSec: 5, maxSec: 180, maxCount: 20 }, defaults: { minSec: 15, maxSec: 60, count: 5 },
};

const str = (v: unknown): string | undefined => (typeof v === 'string' ? v : undefined);
const num = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);

function directionOf(v: unknown): ClipDirection | undefined {
  if (!v || typeof v !== 'object') return undefined;
  const o = v as Record<string, unknown>;
  const source = o.source === 'ai' || o.source === 'keyword' || o.source === 'selection' ? o.source : undefined;
  const runId = str(o.runId);
  if (!source || !runId) return undefined;
  const lines = Array.isArray(o.lines)
    ? o.lines.flatMap((l) => {
      const x = l as Record<string, unknown>;
      const text = str(x?.text); const atSec = num(x?.atSec);
      return text && atSec !== undefined ? [{ text, atSec }] : [];
    })
    : [];
  const terms = Array.isArray(o.terms) ? o.terms.filter((t): t is string => typeof t === 'string') : [];
  return { runId, source, lines, terms, ...(str(o.prompt) ? { prompt: str(o.prompt) } : {}), ...(num(o.relevance) !== undefined ? { relevance: num(o.relevance) } : {}), ...(str(o.reason) ? { reason: str(o.reason) } : {}) };
}

/** A clip from /api/clips (raw document: `_id`, `recordingId`, adjusted edges) or the Library (`id`, `takeId`) as a moment; null when it is not one. */
export function toMoment(raw: unknown): DirectedMoment | null {
  if (!raw || typeof raw !== 'object') return null;
  const o = raw as Record<string, unknown>;
  const id = str(o.id) ?? str(o._id);
  const takeId = str(o.takeId) ?? str(o.recordingId);
  const startSec = num(o.adjustedStartSec) ?? num(o.startSec);
  const endSec = num(o.adjustedEndSec) ?? num(o.endSec);
  if (!id || !takeId || startSec === undefined || endSec === undefined) return null;
  const reasons = Array.isArray(o.reasons) ? o.reasons.filter((r): r is string => typeof r === 'string') : [];
  const direction = directionOf(o.direction);
  return {
    id, takeId, title: str(o.title) || 'Untitled moment', startSec, endSec, score: num(o.score) ?? null, status: str(o.status) ?? 'suggested',
    ...(o.hostMarked || o.marked ? { marked: true } : {}), ...(reasons.length ? { reasons } : {}), ...(direction ? { direction } : {}), files: [],
  };
}

export interface RunGroup<M> { runId: string; title: string; source: ClipDirection['source']; note?: string; clips: M[] }

/** The group's heading: For "pricing" (5), Clips you asked for (3), From the transcript (2). */
export function runTitle(prompt: string | undefined, source: ClipDirection['source'], n: number): string {
  if (source === 'selection') return `From your transcript selection (${n})`;
  const p = (prompt ?? '').trim();
  return p ? `For “${p}” (${n})` : `Clips you asked for (${n})`;
}

/**
 * Directed clips grouped by run, the runs made on this visit first (newest
 * first, as `recent` lists them), then older runs in the order their clips
 * arrive. A run from this visit with no clips still shows, with its note.
 */
export function groupRuns<M extends { direction?: ClipDirection }>(clips: M[], recent: DirectRun[]): Array<RunGroup<M>> {
  const by = new Map<string, M[]>();
  for (const c of clips) {
    if (!c.direction) continue;
    const list = by.get(c.direction.runId);
    if (list) list.push(c); else by.set(c.direction.runId, [c]);
  }
  const out: Array<RunGroup<M>> = [];
  for (const r of recent) {
    const list = by.get(r.id) ?? [];
    by.delete(r.id);
    out.push({ runId: r.id, title: runTitle(r.prompt, r.mode, list.length), source: r.mode, note: list.length ? undefined : r.note, clips: list });
  }
  for (const [runId, list] of by) {
    const d = list[0].direction as ClipDirection;
    out.push({ runId, title: runTitle(d.prompt, d.source, list.length), source: d.source, clips: list });
  }
  return out;
}

export interface LengthPreset { id: string; label: string; minSec: number; maxSec: number }

/** Length chips (Opus Clip's clip length), kept inside the server's limits. */
export function lengthPresets(l: Limits): LengthPreset[] {
  const fit = (min: number, max: number) => ({ minSec: Math.max(l.minSec, min), maxSec: Math.min(l.maxSec, max) });
  return [
    { id: 'short', label: 'Under 30 s', ...fit(10, 30) },
    { id: 'mid', label: '30–60 s', ...fit(30, 60) },
    { id: 'long', label: '60–90 s', ...fit(60, 90) },
  ];
}

/** The form's numbers made valid: whole seconds within the limits, min below max, a count from 1. */
export function clampForm(f: { minSec: number; maxSec: number; count: number }, l: Limits): { minSec: number; maxSec: number; count: number } {
  const whole = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, Math.round(Number.isFinite(v) ? v : lo)));
  const minSec = whole(f.minSec, l.minSec, l.maxSec - 1);
  const maxSec = whole(f.maxSec, minSec + 1, l.maxSec);
  return { minSec, maxSec, count: whole(f.count, 1, l.maxCount) };
}

/** "1:05" or "1:02:05". */
export function clock(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
}

/** A transcript selection as a clip's edges: the first word's start to the last word's end, or why not. */
export function selectionRange(words: Array<{ start: number; end: number }>): { startSec: number; endSec: number } | string {
  if (!words.length) return 'Select some words first.';
  const startSec = Math.min(...words.map((w) => w.start));
  const endSec = Math.max(...words.map((w) => w.end));
  const len = endSec - startSec;
  if (len < 3) return 'Select a little more: a clip is at least 3 seconds.';
  if (len > 600) return 'That is more than 10 minutes. Select a shorter part.';
  return { startSec, endSec };
}
