/**
 * The clip score: a small, explainable model over the detector's signals,
 * shown on a calibrated 0-100 scale (tracker clip-score-learns).
 *
 * Why this shape: creators distrust virality numbers that bunch at 80-99 and
 * do not match what happened after posting (reports/Creator tool user needs.md,
 * need 9). So the score is (1) a weighted mean of a handful of signals a
 * person can check by watching (hook in the first seconds, energy, concrete
 * specifics, length, back-and-forth, questions), (2) mapped through a fixed
 * calibration table so a typical suggestion lands near 50 and only the best
 * few reach 85+, and (3) re-weighted per workspace by how each signal went
 * with that workspace's real results (clipScoreLearn.ts). Every score carries
 * the signals that moved it most, as short "why" chips.
 *
 * A signal that does not apply (no speakers in the words, an older row
 * without the field, no AI read) is left out of the mean rather than counted
 * as zero, so a solo take is not marked down for having no back-and-forth.
 *
 * Pure.
 */

import { CHAT_PEAK_RATIO } from '../config/liveInsightLimits';

export const SCORE_FEATURES = ['hook', 'energy', 'specifics', 'length', 'exchange', 'questions', 'clarity', 'ai', 'chat'] as const;
export type ScoreFeature = typeof SCORE_FEATURES[number];
export type FeatureValues = Partial<Record<ScoreFeature, number>>;
export type ScoreWeights = Record<ScoreFeature, number>;

/** The starting weights every workspace uses until its own results say otherwise. */
export const DEFAULT_WEIGHTS: ScoreWeights = {
  hook: 3,
  energy: 2,
  specifics: 1.5,
  length: 1,
  exchange: 1.5,
  questions: 1,
  clarity: 0.5,
  ai: 3,
  chat: 2,
};

/** The plain words for each signal, as a chip on the card. */
export const FEATURE_LABELS: Record<ScoreFeature, string> = {
  hook: 'strong opening',
  energy: 'high energy',
  specifics: 'concrete specifics',
  length: 'good length',
  exchange: 'back-and-forth',
  questions: 'a question',
  clarity: 'clear audio',
  ai: 'AI read',
  chat: 'chat spiked here',
};

/** What the detector stored about a window (models/Clip.ts IClipSignals), as read here. */
export interface ScoreSignals {
  paceRatio?: number;
  hookCount?: number;
  questionCount?: number;
  meanConfidence?: number;
  durationSec?: number;
  avBoost?: number;
  markBoost?: number;
  hookOpen?: number;
  keywordCount?: number;
  speakerTurns?: number;
  speakers?: number;
  /**
   * The strongest chat peak the clip holds (utils/chatPeaks.ts), as its rate over the session's
   * usual; worked out on read from the take's saved stream chat, never stored. Absent = no peak.
   */
  chatPeak?: number;
}

const clamp01 = (n: number) => Math.max(0, Math.min(1, n));
const num = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);
const IDEAL_SEC = 30;

/** Each signal as 0-1; absent when it does not apply. `aiScore` is the AI moment score (0-100) when one is current. */
export function featuresOf(s: ScoreSignals, aiScore?: number, idealSec = IDEAL_SEC): FeatureValues {
  const out: FeatureValues = {};
  const hooks = num(s.hookCount) ?? 0;
  const open = num(s.hookOpen);
  out.hook = open === undefined ? clamp01(hooks / 2) : clamp01(0.65 * open + 0.35 * clamp01(hooks / 2));
  const pace = num(s.paceRatio);
  const av = (num(s.avBoost) ?? 0) / 30;
  out.energy = clamp01((pace === undefined ? 0.5 : clamp01((pace - 0.85) / 0.45)) * 0.7 + av * 0.9);
  const kw = num(s.keywordCount);
  if (kw !== undefined) out.specifics = clamp01(kw / 3);
  const d = num(s.durationSec);
  if (d !== undefined) out.length = clamp01(1 - Math.abs(d - idealSec) / idealSec);
  const speakers = num(s.speakers);
  if (speakers !== undefined && speakers >= 2) out.exchange = clamp01((num(s.speakerTurns) ?? 0) / 3);
  out.questions = clamp01((num(s.questionCount) ?? 0) / 2);
  const conf = num(s.meanConfidence);
  if (conf !== undefined) out.clarity = clamp01((conf - 0.5) / 0.45);
  if (aiScore !== undefined && Number.isFinite(aiScore)) out.ai = clamp01(aiScore / 100);
  // Only a clip holding a peak gets the signal, and it always lifts (0.6 for a bare peak, up to 1 at three times the bar):
  // a take with chat never marks down the clips the audience was quiet in.
  const chat = num(s.chatPeak);
  if (chat !== undefined && chat > 0) out.chat = 0.6 + 0.4 * clamp01((chat - CHAT_PEAK_RATIO) / (CHAT_PEAK_RATIO * 2));
  return out;
}

/** Weighted mean of the signals that apply, 0-1. */
export function rawScore(f: FeatureValues, w: ScoreWeights): number {
  let sum = 0;
  let weight = 0;
  for (const k of SCORE_FEATURES) {
    const v = f[k];
    if (v === undefined || w[k] <= 0) continue;
    sum += v * w[k];
    weight += w[k];
  }
  return weight > 0 ? sum / weight : 0;
}

/**
 * Raw model output -> 0-100. Points are [raw, shown]: measured over the
 * detector's kept suggestions on the fixture takes in
 * services/__checks__/fixtures/aiQualityTakes.ts (spread across talk styles),
 * (2026-12-10: raw median 0.55, upper quartile 0.69, top tenth 0.71, best 0.72),
 * so a typical suggestion reads about 50, the top tenth about 80, and 90+ needs
 * more than any fixture clip had (a strong AI read, or a workspace whose
 * results lift the signals it is strong in).
 * Monotonic, so ranking is unchanged by the mapping.
 */
export const CALIBRATION: ReadonlyArray<readonly [number, number]> = [
  [0, 0], [0.15, 5], [0.22, 15], [0.3, 28], [0.45, 40], [0.55, 50], [0.65, 62], [0.69, 70], [0.72, 80], [0.76, 90], [0.85, 96], [1, 100],
];

export function calibrate(raw: number): number {
  const r = clamp01(raw);
  for (let i = 1; i < CALIBRATION.length; i++) {
    const [x1, y1] = CALIBRATION[i];
    const [x0, y0] = CALIBRATION[i - 1];
    if (r <= x1) return Math.round(y0 + ((r - x0) / (x1 - x0 || 1)) * (y1 - y0));
  }
  return 100;
}

/** A host's mark is their own vote: a fixed lift on top, never above 100. */
export const MARK_LIFT = 8;

export interface ScoredClip {
  score: number;
  /** The signals that lifted this clip most, strongest first, as chip text. */
  why: string[];
}

/** How much each applying signal adds compared with a middling 0.5 reading, weighted. */
function contributions(f: FeatureValues, w: ScoreWeights): Array<[ScoreFeature, number]> {
  return SCORE_FEATURES.filter((k) => f[k] !== undefined && w[k] > 0).map((k) => [k, ((f[k] as number) - 0.5) * w[k]] as [ScoreFeature, number]);
}

export function scoreClip(s: ScoreSignals, w: ScoreWeights = DEFAULT_WEIGHTS, aiScore?: number, idealSec = IDEAL_SEC): ScoredClip {
  const f = featuresOf(s, aiScore, idealSec);
  const marked = (num(s.markBoost) ?? 0) > 0;
  const score = Math.min(100, calibrate(rawScore(f, w)) + (marked ? MARK_LIFT : 0));
  const why = contributions(f, w)
    .filter(([k, c]) => c > 0.05 && k !== 'ai')
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3)
    .map(([k]) => (k === 'questions' && (num(s.questionCount) ?? 0) > 1 ? `${num(s.questionCount)} questions` : FEATURE_LABELS[k]));
  return { score, why: marked ? ['marked by host', ...why] : why };
}
