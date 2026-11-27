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
  score: number;
  reason: string;
  hook?: string;
  /** 'ai' from the language model; 'transcript' from the words alone (not AI). */
  source: 'ai' | 'transcript';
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
    out[id] = { label: isMomentLabel(m.label) ? m.label : null, score: m.score, reason: typeof m.reason === 'string' ? m.reason : '', hook: typeof m.hook === 'string' && m.hook ? m.hook : undefined, source: m.source };
  }
  return out;
}
