import type { ITranscriptWord } from '../../models/Transcript';
import { candidateIn, scanContext, scanWindows, sentenceCandidates, wordsInWindow, type AvInput, type ClipCandidate, type ScanContext } from '../clipDetectionService';
import { sentenceSpans } from '../clipWindows';
import { isEmptyPlan, matchWindow, sentencesOf, type PromptPlan, type Sentence } from '../../utils/clipPrompt';

/**
 * Directed clipping, the part that needs no AI (Opus Clip ClipAnything's
 * prompt + length + count, Riverside Magic Clips' count and duration): the
 * take is scanned at lengths spread over the person's range, every window is
 * scored by the same detector as the automatic suggestions, the windows that
 * answer the prompt (clipPrompt.ts) are ranked by how much they are about it
 * first and how good a clip they are second, then stretched to whole
 * sentences when the range allows, and the best non-overlapping `count` kept.
 * With no prompt it is the automatic detector with the person's length and
 * count. Pure: no I/O.
 */

export const DIRECT_LIMITS = { minSec: 5, maxSec: 180, maxCount: 20 } as const;
export const DIRECT_DEFAULTS = { minSec: 15, maxSec: 60, count: 5 } as const;
/** Windows overlapping more than this share of the shorter one are the same moment. */
const MAX_OVERLAP = 0.25;
/** How far a cut may move to start or end on a whole sentence. */
const SNAP_SEC = 4;

export interface DirectOptions { prompt: string; minSec: number; maxSec: number; count: number }

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : typeof v === 'string' && v.trim() && Number.isFinite(Number(v)) ? Number(v) : null);

/** The body of POST /api/clips/direct, held to the limits; a message when it cannot be read. */
export function parseDirectOptions(body: unknown): { ok: true; value: DirectOptions } | { ok: false; message: string } {
  const b = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
  if (b.prompt !== undefined && typeof b.prompt !== 'string') return { ok: false, message: 'The prompt must be text.' };
  const prompt = typeof b.prompt === 'string' ? b.prompt.replace(/\s+/g, ' ').trim() : '';
  if (prompt.length > 200) return { ok: false, message: 'Keep the prompt under 200 characters.' };
  const minSec = num(b.minSec) ?? DIRECT_DEFAULTS.minSec;
  const maxSec = num(b.maxSec) ?? Math.max(DIRECT_DEFAULTS.maxSec, minSec);
  const count = num(b.count) ?? DIRECT_DEFAULTS.count;
  if (minSec < DIRECT_LIMITS.minSec || maxSec > DIRECT_LIMITS.maxSec) return { ok: false, message: `Clips can be ${DIRECT_LIMITS.minSec} seconds to ${DIRECT_LIMITS.maxSec / 60} minutes long.` };
  if (maxSec < minSec + 3) return { ok: false, message: 'Make the longest length at least 3 seconds more than the shortest.' };
  if (!Number.isInteger(count) || count < 1 || count > DIRECT_LIMITS.maxCount) return { ok: false, message: `Ask for 1 to ${DIRECT_LIMITS.maxCount} clips.` };
  return { ok: true, value: { prompt, minSec: Math.round(minSec), maxSec: Math.round(maxSec), count } };
}

/** Up to four window lengths spread over the range, ends included. */
export function lengthsFor(minSec: number, maxSec: number): number[] {
  const steps = Math.min(3, Math.max(1, Math.round((maxSec - minSec) / 10)));
  return [...new Set(Array.from({ length: steps + 1 }, (_, i) => Math.round(minSec + ((maxSec - minSec) * i) / steps)))];
}

/**
 * The most windows one run scores. A directed run answers in the request, so
 * a multi-hour take must not scan without bound (security review 2026-12-06):
 * the stride grows with the take until the scan fits.
 */
export const MAX_WINDOWS = 3000;

/** How far windows slide: finer for short clips (2-10 s), and coarser as the take gets longer so lengths x positions stays within MAX_WINDOWS. */
export function strideFor(minSec: number, durationSec: number, lengths = 1): number {
  const fine = Math.max(2, Math.min(10, Math.round(minSec / 4)));
  return Math.max(fine, Math.ceil((Math.max(0, durationSec) * Math.max(1, lengths)) / MAX_WINDOWS));
}

export interface DirectedCandidate extends ClipCandidate {
  /** 0-100: how much it is about the prompt (absent with no prompt). */
  relevance?: number;
  lines: Array<{ text: string; atSec: number }>;
  terms: string[];
  /** Ranking used to pick: relevance first, clip quality second. */
  rank: number;
}

const overlap = (a: { startSec: number; endSec: number }, b: { startSec: number; endSec: number }): number => {
  const o = Math.min(a.endSec, b.endSec) - Math.max(a.startSec, b.startSec);
  return o <= 0 ? 0 : o / Math.min(a.endSec - a.startSec, b.endSec - b.startSec);
};

/** Best first, dropping any that mostly covers a moment already kept. */
export function pickBest<T extends { startSec: number; endSec: number; rank: number }>(list: T[], count: number): T[] {
  const kept: T[] = [];
  for (const c of [...list].sort((a, b) => b.rank - a.rank || a.startSec - b.startSec)) {
    if (kept.some((k) => overlap(c, k) > MAX_OVERLAP)) continue;
    kept.push(c);
    if (kept.length >= count) break;
  }
  return kept;
}

/** Moves the cut out to whole sentences when that stays within the range (a matched line is never cut in half). */
export function toSentences(c: { startSec: number; endSec: number }, sentences: ReadonlyArray<Sentence>, maxSec: number): { startSec: number; endSec: number } {
  const first = sentences.find((s) => s.startSec <= c.startSec + 0.01 && s.endSec > c.startSec);
  const last = [...sentences].reverse().find((s) => s.endSec >= c.endSec - 0.01 && s.startSec < c.endSec);
  let startSec = c.startSec;
  let endSec = c.endSec;
  if (first && c.startSec - first.startSec <= SNAP_SEC && endSec - first.startSec <= maxSec) startSec = first.startSec;
  if (last && last.endSec - c.endSec <= SNAP_SEC && last.endSec - startSec <= maxSec) endSec = last.endSec;
  return { startSec, endSec };
}

const wordsIn = (words: ITranscriptWord[], c: { startSec: number; endSec: number }) => wordsInWindow(words, c.startSec - 0.001, c.endSec + 0.001);

function scored(words: ITranscriptWord[], ctx: ScanContext, sentences: Sentence[], plan: PromptPlan, maxSec: number, c: ClipCandidate): DirectedCandidate | null {
  if (isEmptyPlan(plan)) return { ...c, lines: [], terms: [], rank: c.score };
  const m = matchWindow(plan, wordsIn(words, c), sentences, c.signals.av);
  if (!m) return null;
  const span = toSentences(c, sentences, maxSec);
  const cut = span.startSec !== c.startSec || span.endSec !== c.endSec ? candidateIn(words, ctx, span.startSec, span.endSec) ?? c : c;
  const reasons = [...new Set([...m.signals.slice(0, 1), ...cut.reasons])].slice(0, 4);
  return { ...cut, reasons, relevance: m.relevance, lines: m.lines, terms: m.terms, rank: m.relevance * 0.65 + cut.score * 0.35 };
}

/**
 * The directed candidates of a take, best first. `pool` > count keeps extra
 * ones for the AI to choose from (directedAi.ts); the plain run asks for count.
 */
export function directedCandidates(
  words: ITranscriptWord[], duration: number, plan: PromptPlan, opts: Pick<DirectOptions, 'minSec' | 'maxSec'>, pool: number, marks: number[] = [], av?: AvInput,
): DirectedCandidate[] {
  if (!words.length || duration < opts.minSec) return [];
  const ctx = scanContext(words, duration, marks, av, { minSec: opts.minSec, maxSec: opts.maxSec });
  const lengths = lengthsFor(opts.minSec, opts.maxSec);
  // No prompt: the automatic detector's whole-sentence windows at the person's lengths, while they fit the scan budget.
  const wholeSentences = isEmptyPlan(plan) && sentenceSpans(words, opts.minSec, opts.maxSec).length <= MAX_WINDOWS;
  const windows = wholeSentences ? sentenceCandidates(words, ctx) : scanWindows(words, duration, ctx, lengths, strideFor(opts.minSec, duration, lengths.length), 3);
  const sentences = sentencesOf(words);
  const out: DirectedCandidate[] = [];
  for (const w of windows) {
    const d = scored(words, ctx, sentences, plan, opts.maxSec, w);
    if (d) out.push(d);
  }
  return pickBest(out, pool);
}
