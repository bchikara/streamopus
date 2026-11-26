import { clamp01, mergeEvents, round3, type AvEvent } from './avEvents';

/**
 * Signals clip detection reads from the transcript's timing rather than its
 * words: bursts of fast talking, and quick back-and-forth between people
 * (each word carries the label of the person whose mic it came from). These
 * need no media, so they work for every take with word timings, and the
 * back-and-forth stands in for the crosstalk detector when a take has only
 * one mixed track.
 *
 * Pure: word times in, events out.
 */

export interface TimedWord { start: number; end: number; speaker?: string }

const FAST_WIN_SEC = 6;
const FAST_HOP_SEC = 1;
const FAST_MIN_WORDS = 12;
const FAST_MIN_RATIO = 1.4;

const TURN_WIN_SEC = 10;
const TURN_HOP_SEC = 2;
const TURN_MIN = 4;

/** Words per minute over the time anyone is talking (first word to last). */
function talkingWpm(words: TimedWord[]): number {
  if (words.length < 2) return 0;
  const span = words[words.length - 1].end - words[0].start;
  return span > 0 ? (words.length / span) * 60 : 0;
}

/** Index of the first word starting at or after `t` (words ascending). */
function firstFrom(words: TimedWord[], t: number): number {
  let lo = 0;
  let hi = words.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (words[mid].start < t) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** Six-second stretches spoken at least 1.4 times faster than the take's usual pace. */
export function detectFastTalk(words: TimedWord[]): AvEvent[] {
  const base = talkingWpm(words);
  if (base <= 0) return [];
  const out: AvEvent[] = [];
  const last = words[words.length - 1].end;
  for (let t = words[0].start; t + FAST_WIN_SEC <= last; t += FAST_HOP_SEC) {
    const n = firstFrom(words, t + FAST_WIN_SEC) - firstFrom(words, t);
    if (n < FAST_MIN_WORDS) continue;
    const ratio = (n / FAST_WIN_SEC) * 60 / base;
    if (ratio < FAST_MIN_RATIO) continue;
    out.push({ kind: 'fastTalk', startSec: round3(t), endSec: round3(t + FAST_WIN_SEC), strength: round3(clamp01((ratio - 1.3) / 0.5)) });
  }
  return mergeEvents(out, 0);
}

/** Ten-second stretches where the talking changes hands four times or more. */
export function detectQuickTurns(words: TimedWord[]): AvEvent[] {
  const labelled = words.filter((w) => w.speaker);
  if (new Set(labelled.map((w) => w.speaker)).size < 2) return [];
  const out: AvEvent[] = [];
  const last = labelled[labelled.length - 1].end;
  for (let t = labelled[0].start; t + TURN_WIN_SEC <= last + TURN_HOP_SEC; t += TURN_HOP_SEC) {
    const inside = labelled.slice(firstFrom(labelled, t), firstFrom(labelled, t + TURN_WIN_SEC));
    let turns = 0;
    for (let i = 1; i < inside.length; i++) if (inside[i].speaker !== inside[i - 1].speaker) turns++;
    if (turns < TURN_MIN) continue;
    const people = new Set(inside.map((w) => w.speaker)).size;
    out.push({ kind: 'lively', startSec: round3(t), endSec: round3(t + TURN_WIN_SEC), strength: round3(clamp01(0.3 + (turns - TURN_MIN) / 6)), people });
  }
  return mergeEvents(out, 0);
}
