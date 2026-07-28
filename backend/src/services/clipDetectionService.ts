import type { ITranscriptWord } from '../models/Transcript';
import type { IClipSignals } from '../models/Clip';

/**
 * Transcript-based clip candidate detection.
 *
 * Deliberately heuristic and explainable rather than an LLM call: it is
 * deterministic (same transcript -> same clips, so re-runs are idempotent),
 * costs nothing per recording, and every score can be justified to the user
 * from its signals. An LLM re-ranker can sit on top later; this is the floor,
 * not the ceiling.
 *
 * Pure functions over word timestamps — no I/O, no DB, no ffmpeg — so the
 * scoring can be exercised directly.
 */

/** Bump when scoring changes so existing rows stay attributable + re-scorable. */
export const DETECTOR_VERSION = 'heuristic-v1';

/** Short-form platforms cap around 60s; below ~12s there is no story. */
const MIN_CLIP_SEC = 12;
const MAX_CLIP_SEC = 60;
/** Candidate windows are generated at these target lengths. */
const TARGET_LENGTHS_SEC = [20, 30, 45, 60];
/** Slide the window by this much when scanning. */
const STRIDE_SEC = 5;
/** Overlapping candidates above this fraction are treated as duplicates. */
const MAX_OVERLAP = 0.5;

/**
 * Phrases that tend to precede a self-contained point. Matched as substrings on
 * lowercased text, so they catch mid-sentence use too.
 *
 * KNOWN LIMITATION, measured against real transcripts in this DB: these are
 * tuned for opinion/creator speech and score 0 on technical walkthroughs and
 * interview practice. Pace, confidence and length still rank those sensibly, but
 * the hook component contributes nothing — so ranking is weaker exactly where
 * the content is more expository. Widening this list (or adding a semantic
 * signal) is the highest-value next tuning step, not more weight tinkering.
 */
const HOOK_PHRASES = [
  'the thing is', 'here is why', "here's why", 'the problem with', 'nobody talks about',
  'what most people', 'the mistake', 'i used to think', 'turns out', 'the secret',
  'let me explain', 'the reason', 'what changed', 'the truth is', 'i was wrong',
  'the biggest', 'never do', 'always do', 'you should', 'stop doing',
  'my advice', 'the trick', 'what i learned', 'in my experience',
];

export interface ClipCandidate {
  startSec: number;
  endSec: number;
  transcript: string;
  title: string;
  score: number;
  signals: IClipSignals;
}

/** Words fully inside [start, end). */
function wordsInWindow(words: ITranscriptWord[], start: number, end: number): ITranscriptWord[] {
  return words.filter((w) => w.start >= start && w.end <= end);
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
): { words: ITranscriptWord[]; startSec: number; endSec: number } | null {
  const inside = wordsInWindow(words, start, end);
  if (inside.length < 10) return null;
  return { words: inside, startSec: inside[0].start, endSec: inside[inside.length - 1].end };
}

/**
 * Score 0-100. Weighted so no single signal dominates:
 *   pace 30 · hooks 30 · questions 15 · confidence 15 · length fit 10
 * Pace and hooks lead because they are the two that actually correlate with a
 * segment being a self-contained point rather than filler.
 */
function scoreWindow(signals: IClipSignals, baselineWpm: number, windowWpm: number): number {
  // Pace: reward faster-than-usual delivery, but cap the reward — a runaway
  // ratio usually means a short window with a dense burst, not a better clip.
  const paceScore = baselineWpm > 0
    ? Math.max(0, Math.min(1, (windowWpm / baselineWpm - 0.85) / 0.45)) * 30
    : 15;

  const hookScore = Math.min(1, signals.hookCount / 2) * 30;
  const questionScore = Math.min(1, signals.questionCount / 2) * 15;
  const confidenceScore = signals.meanConfidence * 15;

  // Length fit: 30s is the sweet spot for short-form; taper toward the bounds.
  const ideal = 30;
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

/**
 * Detect clip candidates in a transcript.
 *
 * @param words     word-level timestamps (must be ascending by start)
 * @param duration  full recording length in seconds
 * @param limit     max candidates to return, best first
 */
export function detectClips(
  words: ITranscriptWord[],
  duration: number,
  limit = 10,
): ClipCandidate[] {
  if (words.length === 0 || duration < MIN_CLIP_SEC) return [];

  const baselineWpm = medianWpm(words, duration);
  const candidates: ClipCandidate[] = [];

  for (const target of TARGET_LENGTHS_SEC) {
    if (target > duration) continue;
    for (let start = 0; start + target <= duration; start += STRIDE_SEC) {
      const snapped = snapToWords(words, start, start + target);
      if (!snapped) continue;

      const durationSec = snapped.endSec - snapped.startSec;
      if (durationSec < MIN_CLIP_SEC || durationSec > MAX_CLIP_SEC) continue;

      const text = joinText(snapped.words);
      const lower = text.toLowerCase();

      const signals: IClipSignals = {
        paceRatio: baselineWpm > 0
          ? ((snapped.words.length / durationSec) * 60) / baselineWpm
          : 1,
        hookCount: countHooks(lower),
        questionCount: (text.match(/\?/g) ?? []).length,
        meanConfidence: meanConfidence(snapped.words),
        durationSec: Number(durationSec.toFixed(3)),
      };

      candidates.push({
        // NOT rounded: these must stay exactly on the word boundaries snapped
        // above. Word timestamps carry millisecond precision, so rounding to 2dp
        // shifts the cut off the word edge — which is the whole point of
        // snapping. Round only at the display layer.
        startSec: snapped.startSec,
        endSec: snapped.endSec,
        transcript: text,
        title: deriveTitle(text),
        score: scoreWindow(signals, baselineWpm, (snapped.words.length / durationSec) * 60),
        signals,
      });
    }
  }

  // Greedy non-maximum suppression: keep the best, drop anything that mostly
  // covers the same moment. Without this the output is N near-identical windows
  // of one good 30 seconds.
  candidates.sort((a, b) => b.score - a.score || a.startSec - b.startSec);
  const kept: ClipCandidate[] = [];
  for (const c of candidates) {
    if (kept.some((k) => overlapFraction(c, k) > MAX_OVERLAP)) continue;
    kept.push(c);
    if (kept.length >= limit) break;
  }

  return kept;
}
