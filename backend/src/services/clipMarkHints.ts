import type { ITranscriptWord } from '../models/Transcript';
import { buildSentences, type Sentence } from './chapterText';

/**
 * The host's marks as hints for clip detection (models/Marker.ts).
 *
 * A mark is pressed just after something good was said, not before it, so the
 * moment a mark points at is taken to be the 12 seconds leading up to the
 * press plus 3 seconds after. A candidate that holds most of that span is
 * "marked by host" and gets a clear lift; one that only sits beside the press
 * gets a small one. A mark that no candidate covers gets a candidate of its
 * own, cut on sentence edges around the moment.
 *
 * Pure: times in, numbers out.
 */

export const MARK_LEAD_SEC = 12;
export const MARK_TAIL_SEC = 3;
/** Added to the 0-100 score of a candidate holding the whole marked moment. */
export const MARK_BOOST = 25;
/** Added when the press is inside or within 5 s of the window but the lead-up is mostly outside. */
export const MARK_NEAR_BOOST = 8;
const NEAR_SEC = 5;
/** Share of the marked moment a window must hold to be called marked. */
const COVER_MIN = 0.6;

/** A marked candidate aims for this much before and after the press. */
const AIM_BEFORE_SEC = 20;
const EARLIEST_BEFORE_SEC = 30;
const LATEST_BEFORE_SEC = 8;

export interface MarkHit {
  /** Points to add to the score. */
  boost: number;
  /** The window holds the moment a mark points at. */
  marked: boolean;
  /** The mark behind the boost, seconds from the start of the take. */
  markSec?: number;
}

/** How much of the moment a mark points at lies inside [startSec, endSec]. */
export function markCoverage(startSec: number, endSec: number, markSec: number): number {
  const from = Math.max(0, markSec - MARK_LEAD_SEC);
  const to = markSec + MARK_TAIL_SEC;
  const overlap = Math.min(endSec, to) - Math.max(startSec, from);
  return overlap <= 0 ? 0 : overlap / (to - from);
}

export function coversMark(startSec: number, endSec: number, markSec: number): boolean {
  return markCoverage(startSec, endSec, markSec) >= COVER_MIN;
}

/** The best lift any mark gives this window. */
export function markHit(startSec: number, endSec: number, marks: number[]): MarkHit {
  let best: MarkHit = { boost: 0, marked: false };
  for (const m of marks) {
    const cover = markCoverage(startSec, endSec, m);
    let hit: MarkHit;
    if (cover >= COVER_MIN) hit = { boost: Math.round(MARK_BOOST * cover), marked: true, markSec: m };
    else {
      const away = m < startSec ? startSec - m : m > endSec ? m - endSec : 0;
      hit = away <= NEAR_SEC ? { boost: MARK_NEAR_BOOST, marked: false, markSec: m } : { boost: 0, marked: false };
    }
    if (hit.boost > best.boost) best = hit;
  }
  return best;
}

function startFor(sentences: Sentence[], words: ITranscriptWord[], markSec: number): number | null {
  const aim = markSec - AIM_BEFORE_SEC;
  let best: Sentence | null = null;
  for (const s of sentences) {
    if (s.startSec < markSec - EARLIEST_BEFORE_SEC || s.startSec > markSec - LATEST_BEFORE_SEC) continue;
    if (!best || Math.abs(s.startSec - aim) < Math.abs(best.startSec - aim)) best = s;
  }
  if (best) return best.startSec;
  // One long sentence runs through the whole span (or the mark is at the very start): fall back to a word edge.
  const word = words.find((w) => w.start >= Math.max(0, aim));
  return word && word.start < markSec + MARK_TAIL_SEC ? word.start : null;
}

function endFor(sentences: Sentence[], words: ITranscriptWord[], startSec: number, markSec: number, minSec: number, maxSec: number): number | null {
  const wanted = Math.max(markSec + MARK_TAIL_SEC, startSec + minSec);
  const sentence = sentences.find((s) => s.endSec >= wanted);
  let end = sentence ? sentence.endSec : (words.length ? words[words.length - 1].end : null);
  if (end === null) return null;
  if (end - startSec > maxSec) {
    // The sentence that would finish the thought is too long: stop on the last word that fits.
    const fits = words.filter((w) => w.start >= startSec && w.end <= startSec + maxSec);
    end = fits.length ? fits[fits.length - 1].end : null;
  }
  return end;
}

/**
 * A window around a marked moment, on sentence edges where the speech allows
 * and on word edges always. Null when nothing was said around the mark or the
 * take ends before a clip of `minSec` fits.
 */
export function windowAroundMark(
  words: ITranscriptWord[],
  markSec: number,
  minSec: number,
  maxSec: number,
): { startSec: number; endSec: number } | null {
  if (words.length === 0) return null;
  const sentences = buildSentences(words);
  let startSec = startFor(sentences, words, markSec);
  if (startSec === null) return null;
  const endSec = endFor(sentences, words, startSec, markSec, minSec, maxSec);
  if (endSec === null) return null;
  if (endSec - startSec < minSec) {
    // The take ends soon after the mark: reach further back instead.
    const earlier = words.find((w) => w.start >= endSec - minSec - 3);
    if (!earlier || endSec - earlier.start < minSec) return null;
    startSec = earlier.start;
  }
  return endSec - startSec > maxSec + 0.001 ? null : { startSec, endSec };
}
