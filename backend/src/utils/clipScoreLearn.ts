import { DEFAULT_WEIGHTS, featuresOf, SCORE_FEATURES, type ScoreFeature, type ScoreSignals, type ScoreWeights } from './clipScoreModel';

/**
 * Per-workspace weights for the clip score, learned from what posted clips
 * actually did (ClipOutcome rows: the detector's signals at posting next to
 * the post's results).
 *
 * Deliberately simple and explainable, not a black box: each signal's weight
 * is the starting weight scaled by how that signal ranked alongside real
 * performance (Spearman rank correlation, robust to a few viral outliers),
 * then shrunk towards the starting weight by how much evidence there is
 * (n / (n + SHRINK)). Below MIN_OUTCOMES clips with results the global
 * defaults apply unchanged. Performance is judged within each platform
 * (views on TikTok and views on LinkedIn are not the same thing) as the mean
 * of the percentiles available: reach (views, else impressions), engagement
 * per view, and retention (average view time over clip length).
 *
 * Pure.
 */

export const MIN_OUTCOMES = 8;
const SHRINK = 12;
const MIN_PER_FEATURE = 5;
const MIN_PLATFORM_ROWS = 3;

export interface OutcomeInput {
  platform: string;
  signals: ScoreSignals;
  /** Totals a week in, or the latest once the post is old enough (outcomes.ts decides). */
  values: Partial<Record<'views' | 'impressions' | 'likes' | 'comments' | 'shares' | 'saves' | 'avgViewSec', number>>;
}

export interface FeatureEffect {
  feature: ScoreFeature;
  /** Rank correlation with performance, -1..1; null when the signal did not vary or applied too rarely. */
  rho: number | null;
  weight: number;
}

export interface LearnedModel {
  weights: ScoreWeights;
  /** Clips with results the weights were learned from (0 = defaults). */
  basis: number;
  learned: boolean;
  effects: FeatureEffect[];
}

export const defaultModel = (): LearnedModel => ({ weights: { ...DEFAULT_WEIGHTS }, basis: 0, learned: false, effects: [] });

function ranks(xs: number[]): number[] {
  const order = xs.map((v, i) => [v, i] as const).sort((a, b) => a[0] - b[0]);
  const out = new Array<number>(xs.length);
  for (let i = 0; i < order.length;) {
    let j = i;
    while (j + 1 < order.length && order[j + 1][0] === order[i][0]) j++;
    const r = (i + j) / 2 + 1;
    for (let k = i; k <= j; k++) out[order[k][1]] = r;
    i = j + 1;
  }
  return out;
}

export function spearmanRho(xs: number[], ys: number[]): number | null {
  const n = Math.min(xs.length, ys.length);
  if (n < 3) return null;
  const rx = ranks(xs.slice(0, n));
  const ry = ranks(ys.slice(0, n));
  const mean = (n + 1) / 2;
  let sxy = 0; let sxx = 0; let syy = 0;
  for (let i = 0; i < n; i++) {
    const a = rx[i] - mean; const b = ry[i] - mean;
    sxy += a * b; sxx += a * a; syy += b * b;
  }
  return sxx && syy ? sxy / Math.sqrt(sxx * syy) : null;
}

/** 0-1 percentile of each value among its own list (ties share a rank). */
function percentiles(xs: number[]): number[] {
  if (xs.length < 2) return xs.map(() => 0.5);
  const r = ranks(xs);
  return r.map((v) => (v - 1) / (xs.length - 1));
}

const reachOf = (v: OutcomeInput['values']) => v.views ?? v.impressions;

/** Performance 0-1 per row, judged against the other rows of the same platform; null when the platform has too few. */
export function performance(rows: OutcomeInput[]): Array<number | null> {
  const out = new Array<number | null>(rows.length).fill(null);
  const platforms = new Set(rows.map((r) => r.platform));
  for (const p of platforms) {
    const idx = rows.map((r, i) => (r.platform === p && typeof reachOf(r.values) === 'number' ? i : -1)).filter((i) => i >= 0);
    if (idx.length < MIN_PLATFORM_ROWS) continue;
    const reach = percentiles(idx.map((i) => Math.log1p(reachOf(rows[i].values) as number)));
    const eng = percentiles(idx.map((i) => {
      const v = rows[i].values;
      const acts = (v.likes ?? 0) + (v.comments ?? 0) + 2 * (v.shares ?? 0) + (v.saves ?? 0);
      return acts / Math.max(1, reachOf(v) as number);
    }));
    const withRetention = idx.filter((i) => typeof rows[i].values.avgViewSec === 'number' && (rows[i].signals.durationSec ?? 0) > 0);
    const ret = withRetention.length >= MIN_PLATFORM_ROWS
      ? new Map(withRetention.map((i, k, all) => [i, percentiles(all.map((j) => (rows[j].values.avgViewSec as number) / (rows[j].signals.durationSec as number)))[k]]))
      : new Map<number, number>();
    idx.forEach((i, k) => {
      const parts = [reach[k] * 2, eng[k], ...(ret.has(i) ? [ret.get(i) as number] : [])];
      out[i] = parts.reduce((a, b) => a + b, 0) / (parts.length + 1);
    });
  }
  return out;
}

/** Learn one workspace's weights from its outcomes. Fewer than MIN_OUTCOMES usable rows: the defaults. */
export function learnWeights(rows: OutcomeInput[], defaults: ScoreWeights = DEFAULT_WEIGHTS): LearnedModel {
  const perf = performance(rows);
  const usable = rows.map((r, i) => ({ f: featuresOf(r.signals), p: perf[i] })).filter((x): x is { f: ReturnType<typeof featuresOf>; p: number } => x.p !== null);
  if (usable.length < MIN_OUTCOMES) return { ...defaultModel(), basis: usable.length };
  const lambda = usable.length / (usable.length + SHRINK);
  const weights: ScoreWeights = { ...defaults };
  const effects: FeatureEffect[] = [];
  for (const k of SCORE_FEATURES) {
    if (k === 'ai') { effects.push({ feature: k, rho: null, weight: defaults[k] }); continue; }
    const pairs = usable.filter((u) => u.f[k] !== undefined);
    const rho = pairs.length >= MIN_PER_FEATURE ? spearmanRho(pairs.map((u) => u.f[k] as number), pairs.map((u) => u.p)) : null;
    if (rho !== null) {
      const learned = defaults[k] * Math.max(0.2, Math.min(3, 1 + 2 * rho));
      weights[k] = Number((defaults[k] * (1 - lambda) + learned * lambda).toFixed(3));
    }
    effects.push({ feature: k, rho: rho === null ? null : Number(rho.toFixed(2)), weight: weights[k] });
  }
  return { weights, basis: usable.length, learned: true, effects };
}

/** Plain lines for what the workspace's results taught the score ("Strong openings did well for you"). */
export function learnedNotes(m: LearnedModel): string[] {
  if (!m.learned) return [];
  return m.effects
    .filter((e) => e.rho !== null && Math.abs(e.rho) >= 0.3)
    .sort((a, b) => Math.abs(b.rho as number) - Math.abs(a.rho as number))
    .slice(0, 2)
    .map((e) => `${NOTE_NAMES[e.feature]} ${(e.rho as number) > 0 ? 'went with better results' : 'went with weaker results'} for you`);
}

const NOTE_NAMES: Record<ScoreFeature, string> = {
  hook: 'Strong openings', energy: 'High energy', specifics: 'Concrete specifics', length: 'Lengths near 30 seconds',
  exchange: 'Back-and-forth', questions: 'Questions', clarity: 'Clear audio', ai: 'The AI read', chat: 'Chat peaks',
};
