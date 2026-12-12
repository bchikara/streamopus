/**
 * Moment labels and scores on clip candidates (backend GET /api/clips/moments,
 * services/momentScore). Pure rules for the review: label names, which labels
 * a list holds, and filtering and sorting by label and score.
 * Checked by lib/clips/__checks__/moments.check.mjs.
 */

export const MOMENT_LABELS = ['insight', 'laugh', 'debate', 'story', 'hot-take', 'advice', 'qa'] as const;
export type MomentLabel = typeof MOMENT_LABELS[number];

export const LABEL_NAMES: Record<MomentLabel, string> = {
  insight: 'Insight', laugh: 'Laugh', debate: 'Debate', story: 'Story', 'hot-take': 'Hot take', advice: 'Advice', qa: 'Q&A',
};

export interface MomentView {
  label: MomentLabel | null;
  /** The clip score, 0-100, calibrated so a typical suggestion is about 50 (backend utils/clipScoreModel). */
  score: number;
  /** The signals that lifted the score most ("strong opening", "back-and-forth"). */
  why: string[];
  reason: string;
  hook?: string;
  /** 'ai' from the language model; 'transcript' from the words alone (not AI). */
  source: 'ai' | 'transcript';
  /** The stream chat spiked during or just after this clip (backend services/chatPeaks.ts): seconds on the take's clock, times the usual rate. */
  chat?: ChatSpike;
}

export interface ChatSpike { atSec: number; ratio: number; count: number }

export const CHAT_CHIP = 'chat spiked here';

function readChat(raw: unknown): ChatSpike | undefined {
  const c = raw as Partial<ChatSpike> | null;
  if (!c || typeof c !== 'object') return undefined;
  const ok = [c.atSec, c.ratio, c.count].every((v) => typeof v === 'number' && Number.isFinite(v) && v >= 0);
  return ok ? { atSec: c.atSec as number, ratio: c.ratio as number, count: Math.round(c.count as number) } : undefined;
}

/** "Chat ran 9x its usual rate at 0:40": the one line under a clip that holds a chat peak. */
export function chatLine(c: ChatSpike): string {
  const s = Math.max(0, Math.floor(c.atSec));
  const at = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  const times = c.ratio >= 10 ? Math.round(c.ratio) : Number(c.ratio.toFixed(1));
  return `Chat spiked here: ${times}x its usual rate at ${at} (${c.count} messages in 10 seconds).`;
}

export type MomentAi = { state: 'ready' } | { state: 'not-set-up'; message: string };
export type MomentSort = 'score' | 'time';
/** 'all' or one label. */
export type MomentFilter = 'all' | MomentLabel;

export const isMomentLabel = (v: unknown): v is MomentLabel => typeof v === 'string' && (MOMENT_LABELS as readonly string[]).includes(v);

/** Labels present in the list with how many of each, in the fixed label order. */
export function labelsIn(ids: ReadonlyArray<string>, moments: Readonly<Record<string, MomentView>>): Array<{ label: MomentLabel; count: number }> {
  const counts = new Map<MomentLabel, number>();
  for (const id of ids) {
    const l = moments[id]?.label;
    if (l) counts.set(l, (counts.get(l) ?? 0) + 1);
  }
  return MOMENT_LABELS.filter((l) => counts.has(l)).map((label) => ({ label, count: counts.get(label) ?? 0 }));
}

export interface Arrangeable { id: string; startSec: number; score: number | null; takeIndex?: number }

/**
 * The items with the label asked for, best score first (the AI score when
 * there is one, else the detector's) or in the order they were said.
 * Stable: equal items keep their order.
 */
export function arrange<T>(items: ReadonlyArray<T>, key: (t: T) => Arrangeable, moments: Readonly<Record<string, MomentView>>, filter: MomentFilter, sort: MomentSort): T[] {
  const scoreOf = (a: Arrangeable) => moments[a.id]?.score ?? a.score ?? 0;
  const kept = items.map((item, i) => ({ item, a: key(item), i })).filter(({ a }) => filter === 'all' || moments[a.id]?.label === filter);
  kept.sort((x, y) => {
    if (sort === 'score') return scoreOf(y.a) - scoreOf(x.a) || x.i - y.i;
    return (x.a.takeIndex ?? 0) - (y.a.takeIndex ?? 0) || x.a.startSec - y.a.startSec || x.i - y.i;
  });
  return kept.map((k) => k.item);
}

/** Reads the server's moments map, dropping anything malformed. */
export function readMoments(raw: unknown): Record<string, MomentView> {
  if (typeof raw !== 'object' || raw === null) return {};
  const out: Record<string, MomentView> = {};
  for (const [id, v] of Object.entries(raw as Record<string, unknown>)) {
    const m = v as Partial<MomentView> | null;
    if (!m || typeof m.score !== 'number' || (m.source !== 'ai' && m.source !== 'transcript')) continue;
    const why = Array.isArray(m.why) ? m.why.filter((w): w is string => typeof w === 'string' && w.length > 0 && w.length <= 40).slice(0, 4) : [];
    const chat = readChat((m as { chat?: unknown }).chat);
    out[id] = { label: isMomentLabel(m.label) ? m.label : null, score: m.score, why, reason: typeof m.reason === 'string' ? m.reason : '', hook: typeof m.hook === 'string' && m.hook ? m.hook : undefined, source: m.source, ...(chat ? { chat } : {}) };
  }
  return out;
}

/** What the scores are based on: the workspace's own posted clips once enough have results. */
export interface ScoreBasis { clips: number; learned: boolean; needed: number; notes: string[] }

export function readBasis(raw: unknown): ScoreBasis | null {
  const b = raw as Partial<ScoreBasis> | null;
  if (!b || typeof b !== 'object' || typeof b.clips !== 'number' || typeof b.needed !== 'number') return null;
  const notes = Array.isArray(b.notes) ? b.notes.filter((n): n is string => typeof n === 'string').slice(0, 2) : [];
  return { clips: Math.max(0, Math.floor(b.clips)), learned: b.learned === true, needed: Math.max(1, Math.floor(b.needed)), notes };
}

/** The one line under the list saying where the numbers come from. */
export function basisLine(b: ScoreBasis | null): string {
  if (!b) return '';
  if (b.learned) return `Scores are tuned to your results: based on ${b.clips} of your past clip${b.clips === 1 ? '' : 's'}.`;
  const left = Math.max(0, b.needed - b.clips);
  return b.clips > 0
    ? `Scores use Cue's starting weights. They start learning from your results after ${left} more posted clip${left === 1 ? '' : 's'} with a week of results.`
    : `Scores use Cue's starting weights. Post clips from Cue and they learn from your results after ${b.needed}.`;
}

/** The score's own reasons first, then the detector's (laughter, marked by host), once each. */
export function whyChips(view: Pick<MomentView, 'why' | 'chat'> | undefined, reasons: ReadonlyArray<string> | undefined, max = 4): string[] {
  const out: string[] = [];
  // The audience's own reaction leads (Twitch stream stats, StreamElements: chat spikes are where clips come from).
  for (const r of [...(view?.chat ? [CHAT_CHIP] : []), ...(view?.why ?? []), ...(reasons ?? [])]) {
    const key = r === 'strong opening line' ? 'strong opening' : r;
    if (!out.some((o) => o === key)) out.push(key);
  }
  return out.slice(0, max);
}
