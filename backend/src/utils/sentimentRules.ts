/**
 * Comment sentiment without a model (ana-seo-sentiment): positive, neutral,
 * negative, or a question waiting for an answer. Sprout Social's pattern: one
 * reading per message, summed per post and per show, questions pulled out as
 * a to-do. A small weighted English lexicon (AFINN-style, -3..3) with "not"
 * flipping the next words and "very"/"so" strengthening them; the Engager's
 * own sorting decides first where it is surer (abuse and negative read as
 * negative, praise as positive, a question as a question).
 * Anything unsure is neutral: the summary never claims a mood it cannot back.
 */

export const SENTIMENTS = ['positive', 'neutral', 'negative', 'question'] as const;
export type Sentiment = (typeof SENTIMENTS)[number];
export const isSentiment = (v: unknown): v is Sentiment => typeof v === 'string' && (SENTIMENTS as readonly string[]).includes(v);

const LEXICON: Record<string, number> = {
  love: 3, loved: 3, loving: 2, amazing: 3, awesome: 3, brilliant: 3, excellent: 3, fantastic: 3, incredible: 3, perfect: 3, outstanding: 3, masterpiece: 3,
  great: 2, good: 2, nice: 2, cool: 2, helpful: 2, useful: 2, enjoyed: 2, enjoy: 2, thanks: 2, thank: 2, thx: 2, appreciate: 2, inspiring: 2, insightful: 2,
  fun: 2, funny: 2, hilarious: 2, beautiful: 2, best: 2, wow: 2, wholesome: 2, legend: 2, gem: 2, underrated: 1, agree: 1, interesting: 1, fair: 1, solid: 1,
  like: 1, liked: 1, clear: 1, smart: 1, true: 1, yes: 1, glad: 2, happy: 2, subscribed: 2, fire: 2, goat: 2,
  bad: -2, worse: -2, worst: -3, terrible: -3, awful: -3, horrible: -3, hate: -3, hated: -3, boring: -2, bored: -2, cringe: -2, annoying: -2, disappointed: -2,
  disappointing: -2, wrong: -1, misleading: -2, clickbait: -2, waste: -2, useless: -2, meh: -1, dislike: -2, unsubscribed: -2, unsubscribe: -2, sad: -1,
  confusing: -1, confused: -1, lame: -2, stupid: -3, idiot: -3, trash: -3, garbage: -3, scam: -3, fake: -2, lies: -2, lie: -2, ugh: -2, sucks: -3, broken: -2,
  overrated: -1, angry: -2, mad: -1, upset: -2, problem: -1, issue: -1, fail: -2, failed: -2, rude: -2, unfair: -2, ruined: -3, dumb: -3,
};
const PHRASES: Array<[RegExp, number]> = [
  [/\bwaste of time\b/, -3], [/\bwell done\b/, 2], [/\bgood job\b/, 2], [/\bso good\b/, 2], [/\bnot bad\b/, 1], [/\bno sense\b/, -2], [/\bmade my day\b/, 3],
];
const NEGATORS = new Set(['not', 'no', 'never', 'dont', 'didnt', 'doesnt', 'isnt', 'wasnt', 'cant', 'cannot', 'wont', 'aint', 'hardly']);
const BOOSTERS = new Set(['very', 'so', 'really', 'super', 'extremely', 'absolutely', 'totally', 'too']);
const QUESTION_START = /^(how|what|why|when|where|which|who|whom|whose|can|could|would|will|do|does|did|is|are|should|any)\b/;

const tokens = (text: string): string[] => text.toLowerCase().replace(/[’']/g, '').match(/[\p{L}\p{N}]+/gu) ?? [];

/** Whether the comment asks something (a "?" anywhere, or it opens like a question). */
export function asksQuestion(text: string): boolean {
  const t = text.trim().toLowerCase();
  return t.includes('?') || QUESTION_START.test(t);
}

/** The lexicon's score: words summed, a negator flips the next three, a booster adds half. */
export function lexiconScore(text: string): number {
  const words = tokens(text);
  let score = 0;
  let flip = 0;
  let boost = 1;
  for (const w of words) {
    const v = LEXICON[w];
    if (NEGATORS.has(w)) { flip = 3; continue; }
    if (BOOSTERS.has(w)) { boost = 1.5; continue; }
    if (v !== undefined) score += v * boost * (flip > 0 ? -0.75 : 1);
    if (flip > 0) flip--;
    boost = 1;
  }
  const lower = text.toLowerCase();
  for (const [re, v] of PHRASES) if (re.test(lower)) score += v;
  return score;
}

/**
 * The rules' reading. `category` is the Engager's sorting (services/engage/classify.ts)
 * when known: it already found abuse, questions and praise with its own lists.
 */
export function sentimentOf(text: string, category?: string): Sentiment {
  if (category === 'abuse' || category === 'negative') return 'negative';
  if (category === 'question' || (category !== 'spam' && asksQuestion(text))) return 'question';
  const s = lexiconScore(text);
  if (category === 'praise') return s < 0 ? 'neutral' : 'positive';
  if (s >= 2) return 'positive';
  if (s <= -2) return 'negative';
  return 'neutral';
}

export interface SentimentCounts { positive: number; neutral: number; negative: number; question: number; total: number }
export const emptyCounts = (): SentimentCounts => ({ positive: 0, neutral: 0, negative: 0, question: 0, total: 0 });

export function addCount(c: SentimentCounts, s: Sentiment, n = 1): SentimentCounts {
  c[s] += n;
  c.total += n;
  return c;
}

/**
 * The one-line verdict over a set: "Mostly positive" only with 5+ comments and
 * a clear lead; otherwise the counts speak for themselves.
 */
export function moodLine(c: SentimentCounts): string {
  if (c.total === 0) return 'No comments yet.';
  if (c.total < 5) return `${c.total} comment${c.total === 1 ? '' : 's'} so far: too few to call a mood.`;
  const toned = c.positive + c.negative;
  if (toned === 0) return 'Mostly neutral.';
  const pos = c.positive / c.total;
  const neg = c.negative / c.total;
  if (pos >= 0.5 && pos >= 2 * neg) return 'Mostly positive.';
  if (neg >= 0.3 && neg >= pos) return 'More negative than usual: worth a look.';
  return 'Mixed.';
}

/** Reads one model answer item: an index into the batch and a sentiment. */
export function readAiItem(v: unknown, size: number): { i: number; s: Sentiment } | null {
  if (!v || typeof v !== 'object') return null;
  const r = v as Record<string, unknown>;
  const i = typeof r.n === 'number' ? r.n - 1 : -1;
  if (!Number.isInteger(i) || i < 0 || i >= size || !isSentiment(r.sentiment)) return null;
  return { i, s: r.sentiment };
}
