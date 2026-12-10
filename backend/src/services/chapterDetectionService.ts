import type { ITranscriptWord } from '../models/Transcript';
import { buildSentences, type Sentence } from './chapterText';

/**
 * Where the topic changes in a take, from the transcript alone.
 *
 * TextTiling (Hearst 1997, "TextTiling: Segmenting Text into Multi-paragraph
 * Subtopic Passages"): at every gap between sentences, compare the words used
 * just before with the words used just after. Where the two sides share few
 * words, the talk has moved on. A gap's "depth" is how far its similarity
 * dips below the peaks on either side; deep dips are boundaries.
 *
 * Adapted for speech: blocks are measured in seconds, not paragraphs, and a
 * gap gets a small push when the speech itself signals a new topic (a long
 * pause, "let's talk about", a question from another voice) or when the host
 * marked a moment close by. Limits come from what people complain about in
 * auto-chapters: too many, and cuts in the middle of a sentence. So chapters
 * only start where a sentence starts, never sit closer than a minimum length,
 * and are capped by the take's length.
 *
 * Pure and deterministic: no I/O, same words in, same chapters out. Titles
 * are a separate step (chapterTitler.ts) so a language model can replace it.
 */

export const CHAPTER_GENERATOR_VERSION = 'texttiling-v2';

/** Below this there is nothing to navigate; YouTube also needs three chapters of 10 s or more. */
export const MIN_TAKE_SEC = 120;
const MIN_TAKE_WORDS = 150;
const MIN_SENTENCES = 8;

/** How close to a mark a sentence start must be for the mark to count for it. */
const MARK_BEFORE_SEC = 20;
const MARK_AFTER_SEC = 5;

/** A boundary may move this far to a sentence that sounds like a beginning. */
const REFINE_BEFORE_SEC = 15;
const REFINE_AFTER_SEC = 6;
const REFINE_TURN_BEFORE_SEC = 45;
const REFINE_TURN_AFTER_SEC = 30;

/** The smallest dip in similarity that can be a topic change (0 = identical talk on both sides). */
const MIN_DEPTH = 0.06;

const BONUS_PAUSE = 0.12;
const BONUS_CUE = 0.15;
const BONUS_QUESTION = 0.1;
const BONUS_MARK = 0.15;

/** Openers that announce a new subject. Checked against the start of a sentence. */
const CUE = new RegExp(
  '^(?:(?:so|okay|ok|alright|all right|now|and|well|but|then|anyway)[, ]+)*'
  + "(?:let's (?:talk|move|start|look|go|switch|turn|get|begin|discuss|dive|jump)|let us |moving on|move on to|next up|next,|"
  + 'the (?:next|second|third|fourth|fifth|last|final|other) |another |finally|lastly|first(?:ly)?[, ]|second(?:ly)?[, ]|third(?:ly)?[, ]|'
  + 'to (?:wrap|sum)|in (?:conclusion|summary)|one more |speaking of|switching gears|what (?:is|are|about)|how (?:do|does|did|can|would)|'
  + 'why (?:do|does|did|is|are)|coming to|number (?:one|two|three|four|five))',
  'i',
);

/** Plain discourse markers: weaker than a cue, but still how people start a new thought. */
const OPENER = /^(?:so|okay|ok|alright|all right|now|anyway|well)\b/i;

export interface ChapterMark {
  /** Seconds from the start of the take. */
  atSec: number;
  /** A name the host typed for the mark. A named mark always starts a chapter. */
  label?: string;
}

export interface ChapterLimits {
  minChapterSec: number;
  maxChapters: number;
  blockSec: number;
}

/** One stretch of the take on a single topic, before it has a title. */
export interface ChapterSegment {
  index: number;
  startSec: number;
  endSec: number;
  sentences: Sentence[];
  /** Why this chapter starts here. */
  source: 'start' | 'topic' | 'mark';
  /** The host's own name for it, when it starts at a named mark. */
  markLabel?: string;
}

export type ChapterSkip = 'too-short' | 'no-speech' | 'one-topic';

export interface SegmentationResult {
  segments: ChapterSegment[];
  /** Set when no chapters were made, with the reason. */
  skipped?: ChapterSkip;
  limits: ChapterLimits;
}

const clamp = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, n));

/**
 * About one chapter every four minutes at most, and none shorter than a
 * tenth of the take (45 s to 2.5 min): an hour gets up to 17. A take under
 * SHORT_TAKE_SEC may have one every 80 s instead (a 7 minute take with five
 * subjects had room for only three of its four changes under the four-minute
 * pace; chapter-quality check).
 */
const SHORT_TAKE_SEC = 900;
const SHORT_PACE_SEC = 80;

export function limitsFor(durationSec: number): ChapterLimits {
  const paced = Math.ceil(durationSec / 240) + 2;
  const short = durationSec < SHORT_TAKE_SEC ? Math.floor(durationSec / SHORT_PACE_SEC) : 0;
  const maxChapters = clamp(Math.max(paced, short), 3, 18);
  return {
    minChapterSec: clamp(durationSec / 10, 45, 150),
    maxChapters,
    // Compare about half a chapter on each side. Measured on two long interviews with
    // human chapters: 75 s blocks did no better than evenly spaced cuts, 3 to 4 minutes did.
    blockSec: clamp(durationSec / maxChapters / 2, 30, 240),
  };
}

type Weights = Map<string, number>;

/**
 * Words said all through the take ("AI" in a talk about AI) cannot tell two
 * parts of it apart. Weigh each word by how few stretches of the take use it
 * (inverse document frequency over windows one block long).
 */
export function wordWeights(sentences: Sentence[], blockSec: number): Weights {
  const seen = new Map<string, Set<number>>();
  let windows = 1;
  for (const s of sentences) {
    const w = Math.floor(s.startSec / blockSec);
    windows = Math.max(windows, w + 1);
    for (const t of s.tokens) {
      const set = seen.get(t) ?? new Set<number>();
      set.add(w);
      seen.set(t, set);
    }
  }
  const weights: Weights = new Map();
  for (const [t, set] of seen) weights.set(t, Math.log(1 + windows / set.size));
  return weights;
}

function bag(sentences: Sentence[], from: number, to: number, weights: Weights): Map<string, number> {
  const m = new Map<string, number>();
  for (let i = from; i < to; i++) for (const t of sentences[i].tokens) m.set(t, (m.get(t) ?? 0) + (weights.get(t) ?? 1));
  return m;
}

function cosine(a: Map<string, number>, b: Map<string, number>): number {
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (const [k, v] of a) { na += v * v; const o = b.get(k); if (o) dot += v * o; }
  for (const v of b.values()) nb += v * v;
  return na && nb ? dot / Math.sqrt(na * nb) : 0;
}

/**
 * Similarity of the talk before and after each gap. Gap i sits before
 * sentence i; gap 0 does not exist and stays 1.
 */
export function gapSimilarities(sentences: Sentence[], blockSec: number): number[] {
  const weights = wordWeights(sentences, blockSec);
  const sims = new Array<number>(sentences.length).fill(1);
  for (let i = 1; i < sentences.length; i++) {
    const at = sentences[i].startSec;
    let from = i - 1;
    while (from > 0 && at - sentences[from - 1].startSec <= blockSec) from--;
    let to = i + 1;
    while (to < sentences.length && sentences[to].endSec - at <= blockSec) to++;
    sims[i] = cosine(bag(sentences, from, i, weights), bag(sentences, i, to, weights));
  }
  return sims;
}

function smooth(values: number[]): number[] {
  return values.map((v, i) => {
    if (i === 0) return v;
    const a = values[i - 1] ?? v;
    const b = values[i + 1] ?? v;
    return i === 1 ? (v + b) / 2 : (a + v + b) / 3;
  });
}

/** Hearst's depth score: how far each gap dips below the nearest peak on each side. */
export function depthScores(sims: number[]): number[] {
  const s = smooth(sims);
  return s.map((v, i) => {
    if (i === 0) return 0;
    let l = i;
    while (l > 1 && s[l - 1] >= s[l]) l--;
    let r = i;
    while (r < s.length - 1 && s[r + 1] >= s[r]) r++;
    return (s[l] - v) + (s[r] - v);
  });
}

function markNear(startSec: number, marks: ChapterMark[]): number {
  let best = 0;
  for (const m of marks) {
    const d = startSec - m.atSec;
    if (d < -MARK_BEFORE_SEC || d > MARK_AFTER_SEC) continue;
    best = Math.max(best, 1 - Math.abs(d) / MARK_BEFORE_SEC);
  }
  return best;
}

/** What the speech itself says about a new topic starting at sentence i. */
function speechBonus(sentences: Sentence[], i: number, marks: ChapterMark[]): number {
  const s = sentences[i];
  const prev = sentences[i - 1];
  let bonus = Math.min(1, Math.max(0, s.pauseBeforeSec - 1) / 3) * BONUS_PAUSE;
  if (CUE.test(s.text)) bonus += BONUS_CUE;
  if (s.speaker && prev.speaker && s.speaker !== prev.speaker && /\?/.test(s.text)) bonus += BONUS_QUESTION;
  return bonus + markNear(s.startSec, marks) * BONUS_MARK;
}

/** `weak`: a real dip, but below the cut-off. Only used to break up a very long stretch. */
interface Candidate { sentence: number; score: number; forced: boolean; label?: string; weak?: boolean }

/** How strongly a sentence reads as the start of something: an announced topic, a question, a breath, a new voice. */
function openerStrength(sentences: Sentence[], i: number): number {
  const s = sentences[i];
  const prev = sentences[i - 1];
  let n = 0;
  if (CUE.test(s.text)) n += 2;
  else if (OPENER.test(s.text)) n += 1;
  if (s.pauseBeforeSec >= 1) n += 1;
  const newVoice = Boolean(prev && s.speaker && prev.speaker && s.speaker !== prev.speaker);
  if (!newVoice) return n + (/\?$/.test(s.text) ? 1 : 0);
  // In a conversation the topic usually turns when someone else asks something.
  const turn = sentences.slice(i, i + 3).filter((x) => x.speaker === s.speaker);
  return n + 2 + (turn.some((x) => /\?$/.test(x.text)) ? 1 : 0);
}

/**
 * Word overlap finds the neighbourhood of a topic change, not the sentence:
 * the new words have to pile up first, so the dip is often late. Move the
 * boundary to the sentence close by that sounds most like a beginning (the
 * nearest one on a tie). A conversation gets a wider search, because the turn
 * that changes the subject can be a long answer away.
 */
function refine(sentences: Sentence[], i: number, conversation: boolean): number {
  const at = sentences[i].startSec;
  const before = conversation ? REFINE_TURN_BEFORE_SEC : REFINE_BEFORE_SEC;
  const after = conversation ? REFINE_TURN_AFTER_SEC : REFINE_AFTER_SEC;
  let best = i;
  let bestStrength = openerStrength(sentences, i);
  const consider = (j: number) => {
    const strength = openerStrength(sentences, j);
    const closer = Math.abs(sentences[j].startSec - at) < Math.abs(sentences[best].startSec - at);
    if (strength > bestStrength || (strength === bestStrength && best !== i && closer)) { best = j; bestStrength = strength; }
  };
  for (let j = i - 1; j >= 1 && at - sentences[j].startSec <= before; j--) consider(j);
  for (let j = i + 1; j < sentences.length && sentences[j].startSec - at <= after; j++) consider(j);
  return best;
}

/** A named mark starts a chapter at the sentence that is being said, or the one about to start. */
function forcedCandidates(sentences: Sentence[], marks: ChapterMark[]): Candidate[] {
  const out: Candidate[] = [];
  for (const m of marks) {
    if (!m.label) continue;
    let best = -1;
    for (let i = 1; i < sentences.length; i++) {
      const s = sentences[i];
      if (s.startSec > m.atSec + MARK_AFTER_SEC) break;
      if (s.startSec >= m.atSec - MARK_BEFORE_SEC) best = i;
    }
    if (best > 0) out.push({ sentence: best, score: Number.MAX_SAFE_INTEGER - m.atSec, forced: true, label: m.label });
  }
  return out;
}

function topicCandidates(sentences: Sentence[], marks: ChapterMark[], blockSec: number): Candidate[] {
  const conversation = new Set(sentences.map((x) => x.speaker).filter(Boolean)).size > 1;
  const depth = depthScores(gapSimilarities(sentences, blockSec));
  const scores = depth.map((d, i) => (i === 0 ? 0 : d + speechBonus(sentences, i, marks)));
  const real = scores.slice(1);
  const mean = real.reduce((a, b) => a + b, 0) / real.length;
  const sd = Math.sqrt(real.reduce((a, b) => a + (b - mean) ** 2, 0) / real.length);
  // Hearst's liberal cut-off is mean - sd/2; chapters are capped separately, so use the stricter mean.
  const threshold = mean;
  const out: Candidate[] = [];
  for (let i = 1; i < scores.length; i++) {
    const isPeak = scores[i] >= (scores[i - 1] ?? 0) && scores[i] >= (scores[i + 1] ?? 0);
    // Without a real dip in shared words there is no change of topic, whatever the speech cues say.
    if (!isPeak || depth[i] < MIN_DEPTH || sd === 0) continue;
    out.push({ sentence: refine(sentences, i, conversation), score: scores[i], forced: false, ...(scores[i] > threshold ? {} : { weak: true }) });
  }
  return out;
}

interface Picker { kept: Candidate[]; fits: (c: Candidate) => boolean; startOf: (c: Candidate) => number }

function picker(sentences: Sentence[], durationSec: number, limits: ChapterLimits): Picker {
  const kept: Candidate[] = [];
  const startOf = (c: Candidate) => sentences[c.sentence].startSec;
  const fits = (c: Candidate) => {
    const at = startOf(c);
    // A named mark is the host's decision: it only needs the 10 s a player requires.
    const min = c.forced ? 10 : limits.minChapterSec;
    if (at < min || durationSec - at < min) return false;
    return !kept.some((k) => Math.abs(startOf(k) - at) < min);
  };
  return { kept, fits, startOf };
}

/** While a stretch is longer than `maxGapSec`, start a chapter at the best candidate inside it. */
function fillGaps(p: Picker, sorted: Candidate[], durationSec: number, maxGapSec: number, cap: number): void {
  const tried = new Set<string>();
  while (p.kept.length < cap) {
    const edges = [0, ...p.kept.map(p.startOf).sort((a, b) => a - b), durationSec];
    let from = -1;
    let to = -1;
    for (let i = 1; i < edges.length; i++) {
      const wider = edges[i] - edges[i - 1] > to - from;
      if (edges[i] - edges[i - 1] > maxGapSec && wider && !tried.has(`${edges[i - 1]}-${edges[i]}`)) { from = edges[i - 1]; to = edges[i]; }
    }
    if (from < 0) return;
    tried.add(`${from}-${to}`);
    const inside = sorted.find((c) => p.startOf(c) > from && p.startOf(c) < to && p.fits(c));
    if (inside) p.kept.push(inside);
  }
}

/**
 * Best first, each kept only if every chapter stays at least the minimum
 * length. Most places go to the strongest changes; then any stretch more than
 * twice the average chapter is broken up (an hour without a chapter is no use
 * for getting around); what is left goes to the strongest again.
 */
function choose(candidates: Candidate[], sentences: Sentence[], durationSec: number, limits: ChapterLimits): Candidate[] {
  const sorted = [...candidates].sort((a, b) => b.score - a.score || a.sentence - b.sentence);
  const strong = sorted.filter((c) => !c.weak);
  const cap = limits.maxChapters - 1;
  const p = picker(sentences, durationSec, limits);
  const take = (upTo: number) => {
    for (const c of strong) {
      if (p.kept.length >= upTo) break;
      if (!p.kept.includes(c) && p.fits(c)) p.kept.push(c);
    }
  };
  take(Math.ceil(cap * 0.7));
  if (p.kept.length > 0) fillGaps(p, sorted, durationSec, (2 * durationSec) / limits.maxChapters, cap);
  take(cap);
  return p.kept.sort((a, b) => a.sentence - b.sentence);
}

function toSegments(kept: Candidate[], sentences: Sentence[], durationSec: number): ChapterSegment[] {
  const starts: Array<{ sentence: number; source: ChapterSegment['source']; label?: string }> = [
    { sentence: 0, source: 'start' },
    ...kept.map((k) => ({ sentence: k.sentence, source: (k.forced ? 'mark' : 'topic') as ChapterSegment['source'], label: k.label })),
  ];
  return starts.map((s, n) => {
    const next = starts[n + 1];
    return {
      index: n,
      // The first chapter starts at 0:00 whatever the first word's time is (players require it).
      startSec: n === 0 ? 0 : sentences[s.sentence].startSec,
      endSec: next ? sentences[next.sentence].startSec : durationSec,
      sentences: sentences.slice(s.sentence, next ? next.sentence : sentences.length),
      source: s.source,
      ...(s.label ? { markLabel: s.label } : {}),
    };
  });
}

/**
 * Split a take into chapters.
 *
 * @param words        timed words, ascending
 * @param durationSec  length of the take; the last word's end is used when this is missing or shorter
 * @param marks        moments the host marked while recording
 */
export function segmentChapters(words: ITranscriptWord[], durationSec: number, marks: ChapterMark[] = []): SegmentationResult {
  const lastEnd = words.length ? words[words.length - 1].end : 0;
  const duration = Math.max(durationSec || 0, lastEnd);
  const limits = limitsFor(duration);
  if (words.length === 0) return { segments: [], skipped: 'no-speech', limits };
  const sentences = buildSentences(words);
  if (duration < MIN_TAKE_SEC || words.length < MIN_TAKE_WORDS || sentences.length < MIN_SENTENCES) {
    return { segments: [], skipped: 'too-short', limits };
  }
  const inTake = marks.filter((m) => Number.isFinite(m.atSec) && m.atSec >= 0 && m.atSec <= duration).sort((a, b) => a.atSec - b.atSec);
  const candidates = [...forcedCandidates(sentences, inTake), ...topicCandidates(sentences, inTake, limits.blockSec)];
  const forcedAt = new Set(candidates.filter((c) => c.forced).map((c) => c.sentence));
  const kept = choose(candidates.filter((c) => c.forced || !forcedAt.has(c.sentence)), sentences, duration, limits);
  if (kept.length === 0) return { segments: [], skipped: 'one-topic', limits };
  return { segments: toSegments(kept, sentences, duration), limits };
}
