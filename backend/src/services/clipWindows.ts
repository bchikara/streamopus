import type { ITranscriptWord } from '../models/Transcript';
import { buildSentences, contentTokens, type Sentence } from './chapterText';

/**
 * Where an automatic clip may start and end, and what its first seconds and
 * its words say (tracker viral-detect-transcript, detector heuristic-v2).
 *
 * What creators complain about (reports/Creator tool user needs.md): clips
 * that open or close mid-sentence ("the boundaries of the clip ... make them
 * not directly useful"), several suggestions of the same moment, and openings
 * that take ten seconds to get going. So:
 * - a clip is a run of whole sentences (chapterText.buildSentences: ., ! or
 *   ?, a new speaker, a clear pause), never a fixed-length slice of words;
 *   filler at the very start ("um, so,") is trimmed so it opens on the point;
 * - its first 3 seconds must hold a hook (`openingHook`): a hook phrase, a
 *   question, a number, a bold claim or a direct "you";
 * - two suggestions are the same moment when they overlap much at all, or
 *   when they say mostly the same words (`sameMoment`).
 *
 * Pure.
 */

/** The first seconds a viewer decides in. */
export const HOOK_WINDOW_SEC = 3;
/** An opening at or above this is a hook. */
export const HOOK_MIN = 0.5;

export const HOOK_PHRASES = [
  'the thing is', 'here is why', "here's why", 'the problem with', 'nobody talks about',
  'what most people', 'the mistake', 'i used to think', 'turns out', 'the secret',
  'let me explain', 'the reason', 'what changed', 'the truth is', 'i was wrong',
  'the biggest', 'never do', 'always do', 'you should', 'stop doing',
  'my advice', 'the trick', 'what i learned', 'in my experience',
];

const BOLD_OPENER = new RegExp(
  "^(?:here's|here is|the (?:biggest|best|worst|one|real|secret|problem|truth|mistake|key|hardest|only)\\b|nobody|no one|most people|everyone|stop\\b|never\\b|don't\\b|do not\\b|if you\\b|"
  + "you (?:need|should|have to|can't|won't|don't|probably|might)|i (?:was wrong|learned|never|quit|lost|made|built|failed|almost|remember)|why\\b|what if|imagine|"
  + "the reason|this is (?:why|how|the)|how (?:to|do|does|did|i)\\b|let me tell you|we (?:almost|lost|made|built|failed)|that's (?:why|the)|it turns out)",
  'i',
);

const FILLER = new Set(['um', 'uh', 'uhm', 'erm', 'so', 'and', 'yeah', 'like', 'okay', 'ok', 'well', 'but', 'oh', 'right', 'anyway', 'alright']);
const MAX_FILLER_TRIM = 3;

const bare = (t: string) => t.toLowerCase().replace(/[^\p{L}\p{N}']/gu, '');

/** How strongly a text opens, 0-1. */
export function openingHook(text: string): number {
  const lower = text.toLowerCase().replace(/[’‘]/g, "'").trim();
  if (!lower) return 0;
  if (HOOK_PHRASES.some((p) => lower.includes(p))) return 1;
  if (/^[^.!]*\?/.test(lower)) return 0.9;
  if (BOLD_OPENER.test(lower.replace(/^[^\p{L}\p{N}]+/u, ''))) return 0.8;
  if (/\b\d+(?:[.,]\d+)?\b|\b(?:million|billion|thousand|hundred|percent)\b/.test(lower)) return 0.6;
  if (/\byou(?:r|'re)?\b/.test(lower)) return 0.4;
  return 0;
}

/** Index of the first word after leading filler ("um, so, yeah"), at most a few words in. */
export function skipFiller(words: ReadonlyArray<ITranscriptWord>, from: number, to: number): number {
  let i = from;
  while (i < to - 1 && i - from < MAX_FILLER_TRIM && FILLER.has(bare(words[i].text))) i++;
  return i;
}

/** The words said in the first HOOK_WINDOW_SEC seconds from `from`. */
export function openingText(words: ReadonlyArray<ITranscriptWord>, from: number, to: number): string {
  const until = words[from].start + HOOK_WINDOW_SEC;
  const out: string[] = [];
  for (let i = from; i < to && words[i].start < until; i++) out.push(words[i].text.trim());
  return out.join(' ');
}

const STRONG = new Set(['never', 'always', 'every', 'nobody', 'everyone', 'secret', 'mistake', 'biggest', 'worst', 'best', 'wrong', 'million', 'billion', 'thousand', 'percent', 'free', 'fail', 'failed', 'failure', 'lost', 'doubled', 'tripled', 'fired', 'quit']);

/** Concrete specifics in a run of words: numbers, names (capitalised mid-sentence), strong words. Distinct ones. */
export function keywordCount(words: ReadonlyArray<ITranscriptWord>): number {
  const seen = new Set<string>();
  for (let i = 0; i < words.length; i++) {
    const raw = words[i].text.trim();
    const b = bare(raw);
    if (!b) continue;
    const prev = i > 0 ? words[i - 1].text.trim() : '.';
    const sentenceStart = /[.!?]$/.test(prev);
    if (/\d/.test(b) || STRONG.has(b)) seen.add(b);
    else if (!sentenceStart && /^\p{Lu}\p{Ll}+/u.test(raw) && b !== 'i' && b.length > 2) seen.add(b);
  }
  return seen.size;
}

/** People speaking, and how often the speaker changes. */
export function speakerSignals(words: ReadonlyArray<ITranscriptWord>): { speakers: number; speakerTurns: number } | null {
  const people = new Set<string>();
  let turns = 0;
  let last: string | undefined;
  for (const w of words) {
    if (!w.speaker) continue;
    people.add(w.speaker);
    if (last !== undefined && w.speaker !== last) turns++;
    last = w.speaker;
  }
  return people.size ? { speakers: people.size, speakerTurns: turns } : null;
}

export interface SentenceSpan {
  /** Word index of the first and one past the last word. */
  from: number;
  to: number;
  startSec: number;
  endSec: number;
  /** How the first 3 seconds open, 0-1. */
  hook: number;
}

/** Word index ranges of each sentence (the words are walked once, in order). */
function sentenceRanges(words: ITranscriptWord[], sentences: Sentence[]): Array<{ from: number; to: number }> {
  const out: Array<{ from: number; to: number }> = [];
  let i = 0;
  for (const s of sentences) {
    while (i < words.length && (words[i].start < s.startSec - 1e-6 || !words[i].text?.trim())) i++;
    const from = i;
    while (i < words.length && words[i].end <= s.endSec + 1e-6) i++;
    out.push({ from, to: Math.max(from + 1, i) });
  }
  return out;
}

/**
 * Every run of whole sentences between `minSec` and `maxSec` long. A run
 * starts after any leading filler of its first sentence and ends with its
 * last sentence's last word.
 */
export function sentenceSpans(words: ITranscriptWord[], minSec: number, maxSec: number): SentenceSpan[] {
  const at: number[] = [];
  const clean = words.filter((w, i) => (w.text && w.text.trim() ? (at.push(i), true) : false));
  if (clean.length === 0) return [];
  const sentences = buildSentences(clean);
  const ranges = sentenceRanges(clean, sentences);
  const out: SentenceSpan[] = [];
  for (let a = 0; a < ranges.length; a++) {
    const from = skipFiller(clean, ranges[a].from, ranges[a].to);
    const startSec = clean[from].start;
    const hook = openingHook(openingText(clean, from, clean.length));
    for (let b = a; b < ranges.length; b++) {
      const to = ranges[b].to;
      const endSec = clean[to - 1].end;
      const d = endSec - startSec;
      if (d > maxSec) break;
      if (d >= minSec) out.push({ from: at[from], to: at[to - 1] + 1, startSec, endSec, hook });
    }
  }
  return out;
}

/** Share of the shorter span the two overlap. */
export function overlapShare(a: { startSec: number; endSec: number }, b: { startSec: number; endSec: number }): number {
  const o = Math.min(a.endSec, b.endSec) - Math.max(a.startSec, b.startSec);
  return o <= 0 ? 0 : o / Math.min(a.endSec - a.startSec, b.endSec - b.startSec);
}

/** Jaccard similarity of the content words two texts use. */
export function textSimilarity(a: string, b: string): number {
  const x = new Set(contentTokens(a));
  const y = new Set(contentTokens(b));
  if (!x.size || !y.size) return 0;
  let both = 0;
  for (const t of x) if (y.has(t)) both++;
  return both / (x.size + y.size - both);
}

/** Share of the shorter text's three-word runs that the other text also says (a story told twice, framed differently). */
export function sharedPhrasing(a: string, b: string): number {
  const grams = (t: string) => {
    const w = contentTokens(t);
    const out = new Set<string>();
    for (let i = 0; i + 2 < w.length; i++) out.add(`${w[i]} ${w[i + 1]} ${w[i + 2]}`);
    return out;
  };
  const x = grams(a);
  const y = grams(b);
  const [small, big] = x.size <= y.size ? [x, y] : [y, x];
  if (small.size < 4) return 0;
  let both = 0;
  for (const g of small) if (big.has(g)) both++;
  return both / small.size;
}

/** Overlap above this share, this much shared wording, or this much of one said again in the other, is the same moment. */
export const SAME_OVERLAP = 0.25;
export const SAME_TEXT = 0.5;
export const SAME_PHRASING = 0.35;

export function sameMoment(a: { startSec: number; endSec: number; transcript: string }, b: { startSec: number; endSec: number; transcript: string }): boolean {
  return overlapShare(a, b) > SAME_OVERLAP || textSimilarity(a.transcript, b.transcript) > SAME_TEXT || sharedPhrasing(a.transcript, b.transcript) > SAME_PHRASING;
}
