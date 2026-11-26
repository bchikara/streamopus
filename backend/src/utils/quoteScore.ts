/**
 * Quotable lines from a take, without a language model: every complete
 * sentence of 8 to 35 words is scored on what makes a line worth putting on
 * a card (Headliner and Descript pick quotes the same way people do: a strong
 * claim, a piece of advice, a number, a "not X but Y" turn, a lesson told in
 * the first person), lifted when the host marked the moment (K in the studio)
 * or a clip candidate holds it, and pushed down when it is mostly filler or
 * only a question. Pure; checked by utils/__checks__/quote-score.check.ts.
 */

export const QUOTE_MIN_WORDS = 8;
export const QUOTE_MAX_WORDS = 35;
/** Suggestions shown; the rest are under "Pick any sentence". */
export const QUOTE_SUGGESTIONS = 6;
/** A line scoring under this is never suggested, however few there are. */
export const QUOTE_MIN_SCORE = 45;

/** A mark is pressed just after the good part: the moment it points at (same span as clip detection). */
const MARK_LEAD_SEC = 12;
const MARK_TAIL_SEC = 3;

export interface QuoteSentenceIn {
  startSec: number;
  endSec: number;
  text: string;
  speaker?: string;
  /** Mean speech-to-text confidence, 0..1, when known. */
  confidence?: number;
}

export interface QuoteHints {
  /** Host marks, seconds from the start of the take. */
  marks: readonly number[];
  /** Clip candidates (kept or suggested), with their 0-100 score. */
  clips: ReadonlyArray<{ startSec: number; endSec: number; score: number }>;
}

/** Why a line was picked, as shown under it. */
export type QuoteReason = 'claim' | 'advice' | 'number' | 'contrast' | 'lesson' | 'marked' | 'in-clip';
export const REASON_LABELS: Readonly<Record<QuoteReason, string>> = {
  claim: 'Strong claim', advice: 'Advice', number: 'Has a number', contrast: 'A turn of phrase',
  lesson: 'A lesson', marked: 'You marked it', 'in-clip': 'In a clip',
};

export interface QuoteCandidate extends QuoteSentenceIn {
  index: number;
  words: number;
  score: number;
  reasons: QuoteReason[];
  /** Complete sentence of the right length: can be suggested. */
  quotable: boolean;
}

const CLAIM = /\b(?:the (?:key|secret|truth|problem|point|real|biggest|best|worst|only|hardest|thing) (?:\w+ ){0,3}(?:is|was|are)|most people|nobody|no one|everyone|everybody|always|never|the best|the worst|the only|the most|matters?|changed? everything|is everything|is overrated|is underrated)\b/i;
const ADVICE = /\b(?:you (?:should|need to|have to|must|can't|cannot|don't|won't|will)|if you (?:want|can|don't)|stop|start|don't|make sure|try to|focus on|remember|here's (?:why|how|the)|the trick)\b/i;
const NUMBER = /\d|\b(?:two|three|four|five|six|seven|eight|nine|ten|twenty|thirty|fifty|hundred|thousand|million|billion|percent|half|double|twice)\b/i;
const CONTRAST = /\b(?:not|isn't|wasn't|aren't|never)\b[^.?!]{1,80}?\b(?:but|it's|it is|instead)\b|\b(?:instead of|rather than|the opposite)\b/i;
const LESSON = /\b(?:I (?:learned|learnt|realized|realised|found out|discovered|wish|decided|stopped|started|believe|used to)|what I (?:learned|know|wish)|the (?:lesson|mistake)|taught me|my (?:biggest|best|worst))\b/i;
const FILLER = /\b(?:um+|uh+|erm|like|you know|i mean|sort of|kind of|basically|literally|actually|right\?)\b/gi;
const LEAN_ON_CONTEXT = /^(?:and|but|so|because|or|that|this|it|he|she|they|which|yeah|yes|no|well|okay|ok|oh)\b/i;
const COMPLETE = /[.!]["'”’)]*$/;

export const countWords = (text: string): number => text.split(/\s+/).filter(Boolean).length;

function textScore(text: string, words: number): { points: number; reasons: QuoteReason[] } {
  const reasons: QuoteReason[] = [];
  let points = 0;
  if (CLAIM.test(text)) { points += 14; reasons.push('claim'); }
  if (ADVICE.test(text)) { points += 12; reasons.push('advice'); }
  if (NUMBER.test(text)) { points += 8; reasons.push('number'); }
  if (CONTRAST.test(text)) { points += 14; reasons.push('contrast'); }
  if (LESSON.test(text)) { points += 14; reasons.push('lesson'); }
  if (words >= 12 && words <= 25) points += 6;
  const fillers = (text.match(FILLER) ?? []).length;
  points -= Math.min(36, fillers * 6 + (fillers / Math.max(1, words) > 0.1 ? 12 : 0));
  if (LEAN_ON_CONTEXT.test(text.trim())) points -= 8;
  return { points, reasons };
}

function hintScore(s: QuoteSentenceIn, hints: QuoteHints): { points: number; reasons: QuoteReason[] } {
  const reasons: QuoteReason[] = [];
  let points = 0;
  const marked = hints.marks.some((m) => s.endSec >= m - MARK_LEAD_SEC && s.startSec <= m + MARK_TAIL_SEC);
  if (marked) { points += 18; reasons.push('marked'); }
  const holder = hints.clips.filter((c) => s.startSec >= c.startSec - 0.5 && s.endSec <= c.endSec + 0.5)
    .reduce((best, c) => Math.max(best, c.score), -1);
  if (holder >= 0) { points += 6 + Math.round(holder * 0.08); reasons.push('in-clip'); }
  return { points, reasons };
}

/** One sentence scored, 0-100, with the reasons behind it. */
export function scoreQuote(s: QuoteSentenceIn, index: number, hints: QuoteHints): QuoteCandidate {
  const text = s.text.trim();
  const words = countWords(text);
  const question = /\?["'”’)]*$/.test(text);
  const quotable = words >= QUOTE_MIN_WORDS && words <= QUOTE_MAX_WORDS && COMPLETE.test(text);
  const t = textScore(text, words);
  const h = hintScore(s, hints);
  let score = 40 + t.points + h.points;
  if (question) score -= 30;
  if (!quotable) score -= 20;
  if (s.confidence !== undefined && s.confidence < 0.7) score -= 10;
  return { ...s, text, index, words, score: Math.max(0, Math.min(100, Math.round(score))), reasons: [...t.reasons, ...h.reasons], quotable: quotable && !question };
}

/** Every sentence scored, in take order. */
export const scoreSentences = (sentences: readonly QuoteSentenceIn[], hints: QuoteHints): QuoteCandidate[] =>
  sentences.map((s, i) => scoreQuote(s, i, hints));

/** The best quotable lines, highest first; ties go to the earlier line. */
export function topQuotes(scored: readonly QuoteCandidate[], limit = QUOTE_SUGGESTIONS): QuoteCandidate[] {
  return scored
    .filter((c) => c.quotable && c.score >= QUOTE_MIN_SCORE)
    .sort((a, b) => b.score - a.score || a.index - b.index)
    .slice(0, limit);
}
