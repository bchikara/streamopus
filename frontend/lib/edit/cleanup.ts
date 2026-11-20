/**
 * Clean-up suggestions (filler words, repeated words, long silences) turned
 * into ordinary cuts. The server finds them (GET /api/edits/:id/cleanup,
 * backend services/editCleanup.ts); these pure rules decide what removing one
 * takes out, so every suggestion is a normal cut: one undo step, shown struck
 * through in the transcript, and restorable on its own afterwards.
 *
 * Nothing here clips a word: a filler is removed with the same edge rules as
 * deleting it by hand (lib/edit/text.ts), and a silence cut stays inside the
 * quiet stretch the server measured, with a margin on each side.
 * Checked by lib/edit/__checks__/text.check.mjs.
 */

import { MIN_CLIP_SEC, round3, spoken, totalLength, type EditDoc } from './doc';
import { cutSource, deleteWords, keepOf, MAX_EDIT_CLIPS, REMOVED, restoreRange, restoreWords, type TextOptions, type TextWord, type WordMap } from './text';

export interface FillerSuggestion {
  id: string; kind: 'filler' | 'repeat'; text: string; start: number; end: number; speaker?: string;
  /** First word of the filler in the transcript, and how many words it is ("you know" is 2). */
  wordIndex: number; wordCount?: number;
}
/** `start..end`: where nobody makes a sound. `cutStart..cutEnd`: what the server would remove for the pause it was asked to leave. */
export interface SilenceSuggestion { id: string; start: number; end: number; cutStart: number; cutEnd: number }
export type Suggestion = FillerSuggestion | SilenceSuggestion;
export interface CleanupResult { fillers: FillerSuggestion[]; silences: SilenceSuggestion[] }

export const DEFAULT_MIN_SILENCE_SEC = 1.2;
export const DEFAULT_KEEP_PAUSE_SEC = 0.4;
const EPS = 0.0005;

export const isFiller = (s: Suggestion): s is FillerSuggestion => 'wordIndex' in s;
const lastWord = (f: FillerSuggestion) => f.wordIndex + Math.max(1, f.wordCount ?? 1) - 1;

/** The silences at least `minSec` long. */
export function longSilences(silences: ReadonlyArray<SilenceSuggestion>, minSec: number): SilenceSuggestion[] {
  return silences.filter((s) => s.end - s.start >= minSec - EPS);
}

/**
 * What removing a silence takes out: the quiet stretch less `keepPauseSec`
 * of natural pause, half left on each side (never less than `minKeepSec` a
 * side, so sound is not touched even with the pause set to nothing). At the
 * very start or end of the take nothing is kept on the outer side. The
 * server already keeps the stretch clear of speech (it has the waveform; a
 * transcript word's timing may reach into it, see backend
 * utils/cleanupDetect.ts), so words are not consulted again here.
 * Null when too little is left to cut.
 */
export function silenceCut(s: SilenceSuggestion, keepPauseSec: number, opts?: TextOptions): { start: number; end: number } | null {
  const side = Math.max(Math.max(0, keepPauseSec) / 2, keepOf(opts));
  const start = round3(s.start <= 0.01 ? 0 : s.start + side);
  const end = round3(opts?.duration && s.end >= opts.duration - 0.01 ? opts.duration : s.end - side);
  return end - start >= MIN_CLIP_SEC ? { start, end } : null;
}

export interface CleanupOptions extends TextOptions { keepPauseSec?: number }
const pauseOf = (opts?: CleanupOptions) => opts?.keepPauseSec ?? DEFAULT_KEEP_PAUSE_SEC;

/** Removes one suggestion. Null when there is nothing left of it to remove. */
export function applySuggestion(doc: EditDoc, words: ReadonlyArray<TextWord>, s: Suggestion, opts?: CleanupOptions): EditDoc | null {
  if (isFiller(s)) return deleteWords(doc, words, s.wordIndex, lastWord(s), opts);
  const cut = silenceCut(s, pauseOf(opts), opts);
  return cut ? cutSource(doc, cut.start, cut.end) : null;
}

export interface Applied { doc: EditDoc; places: number; seconds: number; /** Left out because the edit cannot hold more cuts. */ skipped: number }

/** Removes a chosen set of suggestions, each as its own cut (cuts that touch join). Null when none of them changes anything. */
export function applySuggestions(doc: EditDoc, words: ReadonlyArray<TextWord>, chosen: ReadonlyArray<Suggestion>, opts?: CleanupOptions): Applied | null {
  let next = doc;
  let places = 0;
  let skipped = 0;
  for (const s of [...chosen].sort((a, b) => a.start - b.start)) {
    const made = applySuggestion(next, words, s, opts);
    if (!made) continue;
    if (made.clips.length > MAX_EDIT_CLIPS) { skipped++; continue; }
    next = made;
    places++;
  }
  if (places === 0) return null;
  return { doc: next, places, seconds: round3(totalLength(doc) - totalLength(next)), skipped };
}

/** True when the suggestion is already out of the edit. `map` is `mapWords(words, doc)`. */
export function isApplied(doc: EditDoc, words: ReadonlyArray<TextWord>, map: WordMap, s: Suggestion, opts?: CleanupOptions): boolean {
  if (isFiller(s)) {
    for (let i = s.wordIndex; i <= lastWord(s) && i < words.length; i++) if (map.state[i] !== REMOVED) return false;
    return true;
  }
  const cut = silenceCut(s, pauseOf(opts), opts);
  if (!cut) return false;
  return !doc.clips.some((c) => c.end > cut.start + EPS && c.start < cut.end - EPS);
}

/** Brings one removed suggestion back, leaving the cuts around it alone. */
export function restoreSuggestion(doc: EditDoc, words: ReadonlyArray<TextWord>, s: Suggestion, opts?: CleanupOptions): EditDoc | null {
  if (isFiller(s)) return restoreWords(doc, words, s.wordIndex, lastWord(s), opts);
  const cut = silenceCut(s, pauseOf(opts), opts);
  return cut ? restoreRange(doc, cut.start, cut.end, opts) : null;
}

/** What removing the chosen suggestions would take out, without changing anything. */
export function previewTotals(doc: EditDoc, words: ReadonlyArray<TextWord>, chosen: ReadonlyArray<Suggestion>, opts?: CleanupOptions): { places: number; seconds: number } {
  const made = applySuggestions(doc, words, chosen, opts);
  return made ? { places: made.places, seconds: made.seconds } : { places: 0, seconds: 0 };
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** "Removes 2 min 14 s in 87 places". */
export function totalsLabel(totals: { places: number; seconds: number }): string {
  if (totals.places === 0) return 'Nothing left to remove';
  return `Removes ${spoken(totals.seconds)} in ${plural(totals.places, 'place', 'places')}`;
}

/** The undo step's name: "Removed 87 silences", "Removed a filler word". */
export function stepLabel(chosen: ReadonlyArray<Suggestion>, places: number): string {
  const fillers = chosen.every(isFiller);
  const silences = chosen.every((s) => !isFiller(s));
  if (places === 1) return fillers ? 'Removed a filler word' : silences ? 'Removed a silence' : 'Removed 1 suggestion';
  return `Removed ${places} ${fillers ? 'filler words' : silences ? 'silences' : 'suggestions'}`;
}
