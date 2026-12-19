import type { ITranscriptWord } from '../models/Transcript';
import type { IClipSignals } from '../models/Clip';
import { coversMark, markHit, windowAroundMark } from './clipMarkHints';
import type { AvEvent } from '../utils/avEvents';
import { avHit, DEFAULT_AV_WEIGHTS, reasonsFor, type AvWeights } from '../utils/clipAvScore';
import { scoreClip, type ScoreWeights } from '../utils/clipScoreModel';
import {
  HOOK_MIN, HOOK_PHRASES, keywordCount, openingHook, openingText, sameMoment, sentenceSpans, speakerSignals,
} from './clipWindows';

/**
 * Transcript-based clip candidate detection.
 *
 * Deliberately heuristic and explainable rather than an LLM call: it is
 * deterministic (same transcript -> same clips, so re-runs are idempotent),
 * costs nothing per recording, and every score can be justified to the user
 * from its signals. An LLM re-ranker can sit on top later; this is the floor,
 * not the ceiling.
 *
 * The host's marks (K while recording) are hints: a window holding a marked
 * moment is lifted and flagged `hostMarked`, and every mark ends up with a
 * candidate (clipMarkHints.ts). With no marks the output is exactly what it
 * was before marks existed, which is why DETECTOR_VERSION is unchanged: rows
 * are keyed by (recording, window, version), and a bump would list every old
 * suggestion twice after a re-run.
 *
 * Sound and picture moments (laughter, loud moments, talking over each other,
 * movement; services/avSignals) lift a window the same way, up to 30 points,
 * and every candidate carries the reasons it was picked (utils/clipAvScore).
 * With no such moments the scores are exactly what they were before, so
 * DETECTOR_VERSION stays for the same reason as with marks.
 *
 * Since heuristic-v2 automatic suggestions are runs of whole sentences that
 * hook in their first 3 seconds (clipWindows.ts), one per moment, scored by
 * the calibrated clip score (utils/clipScoreModel). The fixed-length scan
 * (scanWindows) stays for directed clipping with a prompt.
 *
 * Pure functions over word timestamps and precomputed moments — no I/O, no
 * DB, no ffmpeg — so the scoring can be exercised directly.
 */

/**
 * Bump when the windows change so existing rows stay attributable + re-scorable.
 * v2 (2026-12-10): whole-sentence windows, a hook in the first 3 s, stricter
 * de-duplication and the calibrated clip score (utils/clipScoreModel). Rows of
 * older versions a re-run supersedes are cleared by the queue when untouched.
 */
export const DETECTOR_VERSION = 'heuristic-v2';
export const OLDER_DETECTOR_VERSIONS = ['heuristic-v1'];

/** Short-form platforms cap around 60s; below ~12s there is no story. */
const MIN_CLIP_SEC = 12;
const MAX_CLIP_SEC = 60;
/** The length short-form does best at; the score tapers away from it. */
const IDEAL_CLIP_SEC = 30;
/** Slide the window by this much when scanning. */
const STRIDE_SEC = 5;
/** Overlapping candidates above this fraction are treated as duplicates (marks and directed runs). */
const MAX_OVERLAP = 0.5;
/** Below this many hooked suggestions, unhooked ones may fill the list (an explanatory talk can have few). */
const MIN_HOOKED = 3;
/** A window cut around a mark may hold fewer words than a scanned one (the host vouched for it). */
const MIN_WORDS = 10;
const MIN_WORDS_MARKED = 5;


export interface ClipCandidate {
  startSec: number;
  endSec: number;
  transcript: string;
  title: string;
  score: number;
  signals: IClipSignals;
  /** The window holds a moment the host marked while recording. */
  hostMarked: boolean;
  /** That mark, seconds from the start of the take. */
  markSec?: number;
  /** Why it was picked, strongest first ("laughter", "loud moment", "strong opening line"). */
  reasons: string[];
  /** The score's own reasons: the signals that lifted it most (utils/clipScoreModel). */
  why: string[];
}

/** Sound and picture moments of the take, and what each kind is worth. */
export interface AvInput {
  events: AvEvent[];
  weights?: AvWeights;
}

/** What every window of one take is scored against. */
export interface ScanContext {
  baselineWpm: number;
  marks: number[];
  av?: AvInput;
  /** The workspace's learned weights (services/clipScore); the defaults when absent. */
  weights?: ScoreWeights;
  /** The lengths a clip may be (default 12-60 s) and the one the length score favours (default 30 s). */
  minSec?: number;
  maxSec?: number;
  idealSec?: number;
}

/** Words fully inside [start, end). */
/** Index of the first word starting at or after `t` (words ascend by start). */
export function firstWordFrom(words: ReadonlyArray<{ start: number }>, t: number): number {
  let lo = 0;
  let hi = words.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (words[mid].start < t) lo = mid + 1; else hi = mid;
  }
  return lo;
}

/** Words fully inside [start, end): found by binary search, so a scan of a long take stays linear in its windows. */
export function wordsInWindow<W extends { start: number; end: number }>(words: W[], start: number, end: number): W[] {
  const out: W[] = [];
  for (let i = firstWordFrom(words, start); i < words.length && words[i].start < end; i++) if (words[i].end <= end) out.push(words[i]);
  return out;
}

function joinText(words: ITranscriptWord[]): string {
  return words.map((w) => w.text).join(' ').replace(/\s+([,.!?;:])/g, '$1').trim();
}

/** Median words-per-minute across the whole transcript, used as the pace baseline. */
function medianWpm(words: ITranscriptWord[], durationSec: number): number {
  if (durationSec <= 0 || words.length === 0) return 0;
  return (words.length / durationSec) * 60;
}

function countHooks(lowerText: string): number {
  return HOOK_PHRASES.reduce((n, p) => (lowerText.includes(p) ? n + 1 : n), 0);
}

function meanConfidence(words: ITranscriptWord[]): number {
  const scored = words.filter((w) => typeof w.confidence === 'number');
  if (scored.length === 0) return 1; // no confidence data -> don't penalise
  return scored.reduce((s, w) => s + (w.confidence ?? 0), 0) / scored.length;
}

/**
 * Snap a window to word boundaries so a clip never opens or closes mid-word.
 * Returns null when the window holds too few words to be worth cutting.
 */
function snapToWords(
  words: ITranscriptWord[],
  start: number,
  end: number,
  minWords = MIN_WORDS,
): { words: ITranscriptWord[]; startSec: number; endSec: number } | null {
  const inside = wordsInWindow(words, start, end);
  if (inside.length < minWords) return null;
  return { words: inside, startSec: inside[0].start, endSec: inside[inside.length - 1].end };
}

/**
 * Score 0-100. Weighted so no single signal dominates:
 *   pace 30 · hooks 30 · questions 15 · confidence 15 · length fit 10
 * Pace and hooks lead because they are the two that actually correlate with a
 * segment being a self-contained point rather than filler.
 */
function scoreWindow(signals: IClipSignals, baselineWpm: number, windowWpm: number, ideal = IDEAL_CLIP_SEC): number {
  // Pace: reward faster-than-usual delivery, but cap the reward — a runaway
  // ratio usually means a short window with a dense burst, not a better clip.
  const paceScore = baselineWpm > 0
    ? Math.max(0, Math.min(1, (windowWpm / baselineWpm - 0.85) / 0.45)) * 30
    : 15;

  const hookScore = Math.min(1, signals.hookCount / 2) * 30;
  const questionScore = Math.min(1, signals.questionCount / 2) * 15;
  const confidenceScore = signals.meanConfidence * 15;

  // Length fit: 30s is the sweet spot for short-form; taper toward the bounds.
  const lengthScore = (1 - Math.min(1, Math.abs(signals.durationSec - ideal) / ideal)) * 10;

  return Math.round(paceScore + hookScore + questionScore + confidenceScore + lengthScore);
}

/**
 * Working title from the most hook-dense sentence, not simply the first one.
 * A window often opens mid-filler and reaches its point a few seconds in;
 * titling from the start then describes the least interesting part of the clip.
 */
function deriveTitle(text: string): string {
  const sentences = text.split(/(?<=[.!?])\s+/).filter((s) => s.trim().length > 0);
  const best = sentences.length > 1
    ? sentences.reduce((a, b) => (countHooks(b.toLowerCase()) > countHooks(a.toLowerCase()) ? b : a))
    : (sentences[0] ?? text);

  // Prefer starting the title at the hook phrase itself when there is one.
  const lower = best.toLowerCase();
  const hit = HOOK_PHRASES
    .map((p) => ({ p, i: lower.indexOf(p) }))
    .filter((h) => h.i >= 0)
    .sort((a, b) => a.i - b.i)[0];
  const from = hit ? best.slice(hit.i) : best;

  const words = from.trim().split(/\s+/);
  const trimmed = words.length <= 10 ? from.trim() : `${words.slice(0, 10).join(' ')}…`;
  const cleaned = trimmed.replace(/^[^A-Za-z0-9]+/, '').trim();
  return cleaned ? cleaned.charAt(0).toUpperCase() + cleaned.slice(1) : 'Untitled clip';
}

function overlapFraction(a: ClipCandidate, b: ClipCandidate): number {
  const overlap = Math.min(a.endSec, b.endSec) - Math.max(a.startSec, b.startSec);
  if (overlap <= 0) return 0;
  return overlap / Math.min(a.endSec - a.startSec, b.endSec - b.startSec);
}

/** Score one window. Null when it holds too few words or is outside the 12-60 s a clip may be. */
function candidateFor(
  words: ITranscriptWord[],
  start: number,
  end: number,
  ctx: ScanContext,
  minWords = MIN_WORDS,
): ClipCandidate | null {
  const { baselineWpm, marks } = ctx;
  const snapped = snapToWords(words, start, end, minWords);
  if (!snapped) return null;
  const durationSec = snapped.endSec - snapped.startSec;
  if (durationSec < (ctx.minSec ?? MIN_CLIP_SEC) || durationSec > (ctx.maxSec ?? MAX_CLIP_SEC)) return null;

  const text = joinText(snapped.words);
  const windowWpm = (snapped.words.length / durationSec) * 60;
  const hit = markHit(snapped.startSec, snapped.endSec, marks);
  const av = ctx.av?.events.length ? avHit(snapped.startSec, snapped.endSec, ctx.av.events, ctx.av.weights ?? DEFAULT_AV_WEIGHTS) : null;
  const people = speakerSignals(snapped.words);
  const signals: IClipSignals = {
    paceRatio: baselineWpm > 0 ? windowWpm / baselineWpm : 1,
    hookCount: countHooks(text.toLowerCase()),
    questionCount: (text.match(/\?/g) ?? []).length,
    meanConfidence: meanConfidence(snapped.words),
    durationSec: Number(durationSec.toFixed(3)),
    hookOpen: openingHook(openingText(snapped.words, 0, snapped.words.length)),
    keywordCount: keywordCount(snapped.words),
    ...(people ?? {}),
    ...(hit.boost ? { markBoost: hit.boost } : {}),
    ...(av?.boost ? { avBoost: av.boost, av: av.parts } : {}),
  };
  const scored = scoreClip({ ...signals, markBoost: hit.marked ? hit.boost : 0 }, ctx.weights, undefined, ctx.idealSec);
  return {
    // NOT rounded: these must stay exactly on the word boundaries snapped
    // above. Word timestamps carry millisecond precision, so rounding to 2dp
    // shifts the cut off the word edge — which is the whole point of
    // snapping. Round only at the display layer.
    startSec: snapped.startSec,
    endSec: snapped.endSec,
    transcript: text,
    title: deriveTitle(text),
    score: scored.score,
    signals,
    hostMarked: hit.marked,
    ...(hit.markSec !== undefined ? { markSec: hit.markSec } : {}),
    reasons: reasonsFor(signals, hit.marked),
    why: scored.why,
  };
}

/**
 * Score of any part of a take by the same rules, without the 12-60 s window
 * detection uses. Trim to fit (clipFormatService) ranks the parts of a long
 * clip with it, so the part kept is the one detection would have liked best.
 * `ignoreLength` leaves the length out, for comparing parts that all fill one limit.
 */
export function scoreSpan(
  words: ITranscriptWord[], duration: number, startSec: number, endSec: number, marks: number[] = [], ignoreLength = false,
): number {
  const inside = wordsInWindow(words, startSec, endSec);
  const durationSec = endSec - startSec;
  if (inside.length === 0 || durationSec <= 0) return 0;
  const text = joinText(inside);
  const baselineWpm = medianWpm(words, duration);
  const windowWpm = (inside.length / durationSec) * 60;
  const signals: IClipSignals = {
    paceRatio: baselineWpm > 0 ? windowWpm / baselineWpm : 1,
    hookCount: countHooks(text.toLowerCase()),
    questionCount: (text.match(/\?/g) ?? []).length,
    meanConfidence: meanConfidence(inside),
    durationSec: ignoreLength ? IDEAL_CLIP_SEC : durationSec,
  };
  return Math.min(100, scoreWindow(signals, baselineWpm, windowWpm) + markHit(startSec, endSec, marks).boost);
}

/**
 * Greedy non-maximum suppression: keep the best, drop anything that mostly
 * covers the same moment. Without this the output is N near-identical windows
 * of one good 30 seconds.
 */
export function suppress(candidates: ClipCandidate[], limit: number): ClipCandidate[] {
  const sorted = [...candidates].sort((a, b) => b.score - a.score || a.startSec - b.startSec);
  const kept: ClipCandidate[] = [];
  for (const c of sorted) {
    if (kept.some((k) => overlapFraction(c, k) > MAX_OVERLAP)) continue;
    kept.push(c);
    if (kept.length >= limit) break;
  }
  return kept;
}

/**
 * Every mark gets a candidate. A mark none of the kept windows covers has one
 * cut around it; unmarked windows over the same moment make way for it, and
 * when the list is full the weakest unmarked window is the one dropped.
 */
function addMarked(kept: ClipCandidate[], words: ITranscriptWord[], ctx: ScanContext, limit: number): ClipCandidate[] {
  let out = [...kept];
  for (const m of ctx.marks) {
    if (out.some((c) => c.hostMarked && coversMark(c.startSec, c.endSec, m))) continue;
    const around = windowAroundMark(words, m, MIN_CLIP_SEC, MAX_CLIP_SEC);
    // The small margin keeps the first and last word inside (windows are start-inclusive, end-inclusive by word).
    const made = around && candidateFor(words, around.startSec - 0.001, around.endSec + 0.001, { ...ctx, marks: [m] }, MIN_WORDS_MARKED);
    if (!made || !made.hostMarked) continue;
    if (out.some((c) => c.hostMarked && overlapFraction(c, made) > MAX_OVERLAP)) continue;
    out = out.filter((c) => c.hostMarked || overlapFraction(c, made) <= MAX_OVERLAP);
    out.push(made);
  }
  out.sort((a, b) => Number(b.hostMarked) - Number(a.hostMarked) || b.score - a.score || a.startSec - b.startSec);
  return out.slice(0, limit).sort((a, b) => b.score - a.score || a.startSec - b.startSec);
}

/** The context every window of a take is scored in (pace baseline, marks inside the take, sound and picture moments). */
export function scanContext(words: ITranscriptWord[], duration: number, marks: number[] = [], av?: AvInput, range?: { minSec: number; maxSec: number }): ScanContext {
  const hints = [...new Set(marks.filter((m) => Number.isFinite(m) && m >= 0 && m <= duration))].sort((a, b) => a - b);
  const ranged = range ? { minSec: range.minSec, maxSec: range.maxSec, idealSec: Math.min(range.maxSec, Math.max(range.minSec, IDEAL_CLIP_SEC)) } : {};
  return { baselineWpm: medianWpm(words, duration), marks: hints, ...(av ? { av } : {}), ...ranged };
}

/** Every scored window at these lengths, sliding by `stride`; the caller filters and suppresses. */
export function scanWindows(words: ITranscriptWord[], duration: number, ctx: ScanContext, lengths: readonly number[], stride = STRIDE_SEC, minWords = MIN_WORDS): ClipCandidate[] {
  const out: ClipCandidate[] = [];
  for (const target of lengths) {
    if (target > duration) continue;
    for (let start = 0; start + target <= duration; start += stride) {
      const c = candidateFor(words, start, start + target, ctx, minWords);
      if (c) out.push(c);
    }
  }
  return out;
}

/** The span [startSec, endSec] (word edges included) scored in `ctx`, whatever its length; null when it holds no words. */
export function candidateIn(words: ITranscriptWord[], ctx: ScanContext, startSec: number, endSec: number): ClipCandidate | null {
  return candidateFor(words, startSec - 0.001, endSec + 0.001, { ...ctx, minSec: 0, maxSec: Number.POSITIVE_INFINITY }, 1);
}

/** One span scored as a candidate whatever its length (a person's own selection); null when it holds no words. */
export function candidateForSpan(words: ITranscriptWord[], duration: number, startSec: number, endSec: number, marks: number[] = []): ClipCandidate | null {
  return candidateIn(words, scanContext(words, duration, marks), startSec, endSec);
}

/** Same moment as one already kept: overlapping, or saying mostly the same words. */
export function suppressSame(candidates: ClipCandidate[], limit: number): ClipCandidate[] {
  const sorted = [...candidates].sort((a, b) => b.score - a.score || a.startSec - b.startSec);
  const kept: ClipCandidate[] = [];
  for (const c of sorted) {
    if (kept.some((k) => sameMoment(c, k))) continue;
    kept.push(c);
    if (kept.length >= limit) break;
  }
  return kept;
}

/** Every run of whole sentences 12-60 s long, scored. */
export function sentenceCandidates(words: ITranscriptWord[], ctx: ScanContext): ClipCandidate[] {
  const out: ClipCandidate[] = [];
  for (const span of sentenceSpans(words, ctx.minSec ?? MIN_CLIP_SEC, ctx.maxSec ?? MAX_CLIP_SEC)) {
    const c = candidateFor(words, span.startSec - 0.001, span.endSec + 0.001, ctx);
    if (c) out.push(c);
  }
  return out;
}

/**
 * Detect clip candidates in a transcript: runs of whole sentences whose first
 * 3 seconds hook (clipWindows.ts), best calibrated score first, one per
 * moment. When a take has fewer than MIN_HOOKED hooked moments, unhooked ones
 * fill the rest of the list, so an explanatory talk still gets suggestions.
 *
 * @param words     word-level timestamps (must be ascending by start)
 * @param duration  full recording length in seconds
 * @param limit     max candidates to return, best first
 * @param marks     moments the host marked while recording, seconds from the start
 * @param av        sound and picture moments of the take (services/avSignals), when known
 * @param weights   the workspace's learned score weights (services/clipScore), else the defaults
 */
export function detectClips(
  words: ITranscriptWord[],
  duration: number,
  limit = 10,
  marks: number[] = [],
  av?: AvInput,
  weights?: ScoreWeights,
): ClipCandidate[] {
  if (words.length === 0 || duration < MIN_CLIP_SEC) return [];

  const ctx = { ...scanContext(words, duration, marks, av), ...(weights ? { weights } : {}) };
  const all = sentenceCandidates(words, ctx);
  const hooked = suppressSame(all.filter((c) => (c.signals.hookOpen ?? 0) >= HOOK_MIN), limit);
  const kept = hooked.length >= Math.min(MIN_HOOKED, limit)
    ? hooked
    : suppressSame([...hooked, ...all.filter((c) => (c.signals.hookOpen ?? 0) < HOOK_MIN && !hooked.some((h) => sameMoment(h, c)))], limit);
  return ctx.marks.length ? addMarked(kept, words, ctx, limit) : kept;
}
