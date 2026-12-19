/**
 * Changing EditDoc.captions: the look, manual line breaks, splits, joins and
 * hidden words, and the word corrections that go to the transcript ("fix
 * all" keeps each word's own punctuation). Pure; the Captions panel commits
 * the results as undo steps. Fixes are anchored to a word's SOURCE start, so
 * they follow the words through cuts and reordering.
 * Checked by lib/edit/__checks__/captions.check.mjs.
 */

import { resolveLook, type CaptionLook, type EditCaptions } from './captionLook';
import type { Cue } from './captions';
import { editedLength, isFreeze, sourceSpan, type ClipTiming } from './clipTime';

const EPS = 0.0005;
const round3 = (n: number) => Math.round(n * 1000) / 1000;
type FixList = 'splits' | 'joins' | 'lineBreaks';

export function withLook(c: EditCaptions, patch: Partial<CaptionLook>, style = 'custom'): EditCaptions {
  return { ...c, style, look: { ...resolveLook(c), ...patch } };
}

const without = (list: number[] | undefined, t: number) => (list ?? []).filter((x) => Math.abs(x - t) > EPS);
const tidy = (c: EditCaptions): EditCaptions => {
  const out: EditCaptions = { ...c };
  for (const k of ['splits', 'joins', 'lineBreaks', 'hidden'] as const) if (!out[k]?.length) delete out[k];
  return out;
};

export const hasFix = (c: EditCaptions, list: FixList, source: number) => (c[list] ?? []).some((x) => Math.abs(x - source) <= EPS);

/** Sets one kind of fix at a word (and clears the fixes it contradicts), or removes it. */
export function setFix(c: EditCaptions, list: FixList, source: number, on: boolean): EditCaptions {
  const t = round3(source);
  const next: EditCaptions = { ...c, splits: without(c.splits, t), joins: without(c.joins, t), lineBreaks: list === 'lineBreaks' ? without(c.lineBreaks, t) : c.lineBreaks };
  if (on) next[list] = [...(next[list] ?? []), t].sort((a, b) => a - b);
  return tidy(next);
}

/** Joins a cue with the one after it: drops a split or line break at the next cue's first word and keeps the two together. */
export function joinNext(c: EditCaptions, next: Cue): EditCaptions {
  const t = next.lines[0].words[0].source;
  return tidy({ ...c, splits: without(c.splits, t), lineBreaks: without(c.lineBreaks, t), joins: [...without(c.joins, t), round3(t)].sort((a, b) => a - b) });
}

/** Hides words starting in [start, end) SOURCE seconds from captions; overlapping ranges merge. */
export function hide(c: EditCaptions, start: number, end: number): EditCaptions {
  const all = [...(c.hidden ?? []), { start: round3(start), end: round3(end) }].sort((a, b) => a.start - b.start);
  const merged: Array<{ start: number; end: number }> = [];
  for (const r of all) {
    const last = merged[merged.length - 1];
    if (last && r.start <= last.end + EPS) last.end = Math.max(last.end, r.end);
    else merged.push({ ...r });
  }
  return tidy({ ...c, hidden: merged });
}

/** Shows a hidden range again (by its index in `hidden`). */
export function unhide(c: EditCaptions, index: number): EditCaptions {
  return tidy({ ...c, hidden: (c.hidden ?? []).filter((_, i) => i !== index) });
}

/** The SOURCE ranges an EDITED range covers, for hiding captions over a timeline selection. */
export function sourceRanges(clips: ReadonlyArray<ClipTiming>, from: number, to: number): Array<{ start: number; end: number }> {
  const out: Array<{ start: number; end: number }> = [];
  let at = 0;
  for (const c of clips) {
    const len = editedLength(c);
    const a = Math.max(from, at);
    const b = Math.min(to, at + len);
    if (b - a > EPS && !isFreeze(c)) { const s = sourceSpan(c, a - at, b - at); out.push({ start: round3(s.start), end: round3(s.end) }); }
    at += len;
  }
  return out;
}

export interface WordChange { i: number; from: string; to: string }
const PUNCT_EDGE = /^([^\p{L}\p{N}]*)(.*?)([^\p{L}\p{N}]*)$/u;
const core = (s: string) => (PUNCT_EDGE.exec(s.trim())?.[2] ?? s).toLocaleLowerCase();

/** Words that say the same as word `i` (same letters and digits, any case or punctuation around them). */
export function sameWords(words: ReadonlyArray<{ text: string }>, i: number): number[] {
  const want = core(words[i]?.text ?? '');
  if (!want) return [i];
  const out: number[] = [];
  words.forEach((w, k) => { if (core(w.text) === want) out.push(k); });
  return out;
}

/**
 * The corrections for typing `typed` over word `i`: that word gets `typed`
 * as it is; with `all`, every word that says the same gets the typed word's
 * core with its own punctuation around it ("Q," becomes "Cue,").
 */
export function corrections(words: ReadonlyArray<{ text: string }>, i: number, typed: string, all: boolean): WordChange[] {
  const to = typed.replace(/\s+/g, ' ').trim();
  if (!to) return [];
  const typedCore = PUNCT_EDGE.exec(to)?.[2] || to;
  const out: WordChange[] = [];
  for (const k of all ? sameWords(words, i) : [i]) {
    const from = words[k].text;
    let next = to;
    if (k !== i) { const m = PUNCT_EDGE.exec(from.trim()); next = m ? `${m[1]}${typedCore}${m[3]}` : typedCore; }
    if (next !== from) out.push({ i: k, from, to: next });
  }
  return out;
}
