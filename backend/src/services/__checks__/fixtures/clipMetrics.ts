import type { ITranscriptWord } from '../../../models/Transcript';
import { buildSentences } from '../../chapterText';
import { openingHook, openingText, sameMoment, skipFiller, HOOK_MIN } from '../../clipWindows';

/**
 * Quality numbers for a list of suggested clips on one take, used by the
 * clip-quality check (and to print before/after when the detector changes):
 * - duplicateRate: share of clips that are the same moment as a better one
 *   (overlap over a quarter of the shorter, or mostly the same words);
 * - boundaryErrors: share of clips that start or end inside a sentence
 *   (a start after leading filler counts as the sentence's start);
 * - hookRate: share whose first 3 seconds hold a hook;
 * - scores: the numbers shown, for the spread.
 */

export interface ClipLike { startSec: number; endSec: number; transcript: string; score: number }
export interface ClipMetrics { clips: number; duplicateRate: number; boundaryErrors: number; hookRate: number; scores: number[] }

const EPS = 0.002;

export function clipMetrics(words: ITranscriptWord[], clips: ClipLike[]): ClipMetrics {
  const sentences = buildSentences(words);
  const starts: number[] = [];
  const ends: number[] = [];
  let i = 0;
  for (const s of sentences) {
    while (i < words.length && words[i].start < s.startSec - EPS) i++;
    const from = i;
    let to = from;
    while (to < words.length && words[to].end <= s.endSec + EPS) to++;
    starts.push(s.startSec, words[skipFiller(words, from, Math.max(from + 1, to))]?.start ?? s.startSec);
    ends.push(s.endSec);
    i = to;
  }
  const at = (list: number[], t: number) => list.some((x) => Math.abs(x - t) <= EPS);
  let dup = 0;
  const sorted = [...clips].sort((a, b) => b.score - a.score);
  sorted.forEach((c, k) => { if (sorted.slice(0, k).some((o) => sameMoment(c, o))) dup++; });
  const boundary = clips.filter((c) => !at(starts, c.startSec) || !at(ends, c.endSec)).length;
  const hooked = clips.filter((c) => {
    const from = words.findIndex((w) => Math.abs(w.start - c.startSec) <= EPS);
    return from >= 0 && openingHook(openingText(words, from, words.length)) >= HOOK_MIN;
  }).length;
  const n = Math.max(1, clips.length);
  return { clips: clips.length, duplicateRate: dup / n, boundaryErrors: boundary / n, hookRate: hooked / n, scores: clips.map((c) => c.score) };
}

export function spread(scores: number[]): { sd: number; min: number; max: number; share80to99: number } {
  if (!scores.length) return { sd: 0, min: 0, max: 0, share80to99: 0 };
  const mean = scores.reduce((a, b) => a + b, 0) / scores.length;
  const sd = Math.sqrt(scores.reduce((a, b) => a + (b - mean) ** 2, 0) / scores.length);
  return { sd, min: Math.min(...scores), max: Math.max(...scores), share80to99: scores.filter((s) => s >= 80 && s <= 99).length / scores.length };
}
