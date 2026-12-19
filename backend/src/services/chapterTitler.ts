import type { ChapterSegment } from './chapterDetectionService';
import { isContentWord, isStopword, rawTokens, spokenWords, stem } from './chapterText';

/**
 * Chapter titles. The step is behind an interface so a language model can
 * take it over later without touching detection or storage: implement
 * `ChapterTitler`, return one title per segment, and pass it to
 * `generateChapters`.
 *
 * The titler that runs today uses only the transcript. In order:
 * 1. the host's own name for a mark that starts the chapter;
 * 2. a short question the chapter opens with, if it is about the chapter's
 *    main words ("What is system design?");
 * 3. what the speaker says they are turning to ("let's talk about X");
 * 4. the phrases that are frequent in this chapter and rare in the others.
 * These are drafts taken from the speaker's own words, not summaries; the
 * Library says so and every title can be renamed.
 */

export interface ChapterTitler {
  /** Stored with the chapters so drafts from an older titler can be told apart. */
  name: string;
  titles(segments: ChapterSegment[]): Promise<string[]> | string[];
}

export const MAX_TITLE_CHARS = 100;

const GENERIC = /^(?:part \d+|intro(?:duction)?|chapter \d+|conclusion|outro|summary|discussion|question|questions|q ?& ?a|topic|things?|stuff|people|more thoughts|it|this|that)$/i;
const VAGUE_ONLY = /^(?:(?:the|a|an|this|that|it|they|some|more|other|one|two|really|just|so|and|okay)\s*)+$/i;

/** A title that says nothing about its part ("Part 3", "Introduction", a lone pronoun). */
export function isGenericTitle(title: string): boolean {
  const t = title.replace(/[?.!,]/g, '').trim();
  if (!t || GENERIC.test(t) || VAGUE_ONLY.test(t)) return true;
  return t.split(/\s+/).filter((w) => w.length > 2).length === 0;
}
const MAX_PHRASE_WORDS = 3;
const MAX_TITLE_WORDS = 7;

const LEAD_IN = /^(?:(?:so|okay|ok|alright|all right|now|and|well|but|then|anyway|um|uh|yeah|right)[, ]+)+/i;
const VAGUE = /\b(?:it|that|this|they|them|those|these|he|she|him|her)\b/i;
const TURNING_TO = /(?:let's|let us|i want to|i wanted to|i'd like to|we're going to|we are going to|i'm going to|we will|we'll|let me)\s+(?:now\s+)?(?:talk|speak|chat|discuss|move on|move|look|dive|go|jump|switch|turn|start|begin|get)(?:\s+(?:a bit|a little|briefly))?\s*(?:about|to|into|at|on|with|through)?\s+(.+)/i;

function capitalise(s: string): string {
  const t = s.trim().replace(/^[^\p{L}\p{N}]+/u, '').replace(/[\s,;:.\-–]+$/, '');
  return t ? t.charAt(0).toUpperCase() + t.slice(1) : '';
}

function fit(title: string): string {
  return title.length <= MAX_TITLE_CHARS ? title : `${title.slice(0, MAX_TITLE_CHARS - 1).trimEnd()}…`;
}

function termCounts(segment: ChapterSegment): Map<string, number> {
  const m = new Map<string, number>();
  for (const s of segment.sentences) for (const t of s.tokens) m.set(t, (m.get(t) ?? 0) + 1);
  return m;
}

/** tf-idf over the take's chapters: frequent here, rare elsewhere. */
function termWeights(counts: Map<string, number>[], n: number): Map<string, number> {
  const weights = new Map<string, number>();
  for (const [term, tf] of counts[n]) {
    const df = counts.reduce((d, c) => d + (c.has(term) ? 1 : 0), 0);
    weights.set(term, tf * (Math.log((counts.length + 1) / (df + 1)) + 0.3));
  }
  return weights;
}

interface Phrase { key: string; surface: Map<string, number>; count: number; words: number; weight: number }

/** Runs of content words as they were said ("consumer groups"), up to three words. */
function phrasesOf(segment: ChapterSegment, weights: Map<string, number>): Phrase[] {
  const found = new Map<string, Phrase>();
  const add = (said: string[]) => {
    const stems = said.map((w) => stem(w.toLowerCase()));
    const key = stems.join(' ');
    const p = found.get(key) ?? { key, surface: new Map<string, number>(), count: 0, words: said.length, weight: stems.reduce((s, t) => s + (weights.get(t) ?? 0), 0) };
    // Kept as it was written, so names keep their capitals ("Redis", "John von Neumann").
    const text = said.join(' ');
    p.surface.set(text, (p.surface.get(text) ?? 0) + 1);
    p.count++;
    found.set(key, p);
  };
  for (const s of segment.sentences) {
    // Split at punctuation first, so a phrase never spans two clauses.
    for (const clause of s.text.split(/[.,;:!?()"]+/)) {
      const said = spokenWords(clause);
      for (let i = 0; i < said.length; i++) {
        for (let len = 1; len <= MAX_PHRASE_WORDS && i + len <= said.length; len++) {
          const run = said.slice(i, i + len);
          if (!run.every((w) => isContentWord(w.toLowerCase()))) break;
          add(run);
        }
      }
    }
  }
  return [...found.values()];
}

function surfaceOf(p: Phrase): string {
  return [...p.surface.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0][0];
}

/**
 * Phrases worth a title: said more than once, or a single word said at least
 * three times. When nothing is repeated, the heaviest two- or three-word
 * phrase stands in (a lone word said once or twice is noise, not a topic).
 */
function rank(phrases: Phrase[]): Phrase[] {
  const score = (p: Phrase) => p.weight * Math.log(1 + p.count) * (p.words > 1 ? 2 : 1);
  const order = (a: Phrase, b: Phrase) => score(b) - score(a) || b.words - a.words || a.key.localeCompare(b.key);
  const repeated = phrases.filter((p) => (p.words > 1 ? p.count >= 2 : p.count >= 3)).sort(order);
  if (repeated.length) return repeated;
  return phrases.filter((p) => p.words > 1).sort(order).slice(0, 1);
}

function keyPhraseTitle(segment: ChapterSegment, weights: Map<string, number>): string {
  const ranked = rank(phrasesOf(segment, weights));
  if (ranked.length === 0) return '';
  const first = ranked[0];
  const firstStems = new Set(first.key.split(' '));
  // A second phrase only if it adds different words.
  const second = ranked.slice(1, 8).find((p) => !p.key.split(' ').some((t) => firstStems.has(t)) && ![...firstStems].some((t) => p.key.includes(t)));
  const a = surfaceOf(first);
  if (!second || first.words + second.words > 5) return capitalise(a);
  return capitalise(`${a}, ${surfaceOf(second)}`);
}

/** Whether a sentence uses one of the words this chapter says most. */
function aboutTopTerms(text: string, counts: Map<string, number>): boolean {
  const top = [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 8).map(([t]) => t);
  const said = new Set(rawTokens(text).filter(isContentWord).map(stem));
  return top.some((t) => said.has(t));
}

function openingQuestion(segment: ChapterSegment, counts: Map<string, number>): string {
  for (const s of segment.sentences.slice(0, 2)) {
    const text = s.text.replace(LEAD_IN, '').trim();
    const words = text.split(/\s+/).length;
    if (!text.endsWith('?') || words < 3 || words > 9) continue;
    // "How do I solve it?" names nothing once it is lifted out of the conversation.
    if (VAGUE.test(text)) continue;
    if (aboutTopTerms(text, counts)) return capitalise(text.slice(0, -1)).concat('?');
  }
  return '';
}

/** "let's talk about real time pub/sub, which is..." -> "Real time pub/sub". */
function statedTopic(segment: ChapterSegment, counts: Map<string, number>): string {
  for (const s of segment.sentences.slice(0, 2)) {
    const m = TURNING_TO.exec(s.text);
    if (!m) continue;
    const clause = m[1].split(/[.,;:!?]| (?:which|because|that|so|and then|where|when|since|but) /i)[0].trim();
    const words = clause.split(/\s+/).filter(Boolean);
    while (words.length && isStopword(words[0].toLowerCase())) words.shift();
    while (words.length && isStopword(words[words.length - 1].toLowerCase())) words.pop();
    if (words.length === 0 || words.length > MAX_TITLE_WORDS) continue;
    const topic = words.join(' ');
    if (aboutTopTerms(topic, counts)) return capitalise(topic);
  }
  return '';
}

/**
 * When no phrase stands out: the first few words of the chapter's first
 * sentence that says something (lead-in filler dropped), so a chapter is
 * never left as "Part 3", which says nothing in a player's list.
 */
function openingWords(segment: ChapterSegment): string {
  for (const s of segment.sentences.slice(0, 4)) {
    const text = s.text.replace(LEAD_IN, '').replace(/[.!?]+$/, '').trim();
    const words = text.split(/\s+/);
    if (words.filter((w) => isContentWord(w.toLowerCase())).length < 2) continue;
    return capitalise(words.slice(0, MAX_TITLE_WORDS - 1).join(' '));
  }
  return '';
}

/** Titles from the transcript's own words. No model, no network. Two chapters never share a title. */
export const keyPhraseTitler: ChapterTitler = {
  name: 'keyphrase-v2',
  titles(segments) {
    const counts = segments.map(termCounts);
    const used = new Set<string>();
    return segments.map((segment, n) => {
      if (segment.markLabel) return fit(capitalise(segment.markLabel) || segment.markLabel);
      const weights = termWeights(counts, n);
      const options = [openingQuestion(segment, counts[n]), statedTopic(segment, counts[n]), keyPhraseTitle(segment, weights), openingWords(segment)];
      const title = options.find((t) => t && !isGenericTitle(t) && !used.has(t.toLowerCase())) ?? `Part ${n + 1}`;
      used.add(title.toLowerCase());
      return fit(title);
    });
  },
};
