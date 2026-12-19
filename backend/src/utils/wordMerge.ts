/**
 * Word corrections from several editors at once, merged word by word
 * (tracker collab-coediting, phase 2). Each change names the text the editor
 * saw (`from`). A word still showing that text takes the change; a word
 * already showing the new text needs nothing; a word someone else corrected
 * in the meantime keeps their text and is answered back as `skipped`, so the
 * editor shows it and can say who changed it. Phase 1 refused the whole
 * batch with 409 instead. Pure; checked by utils/__checks__/word-merge.check.ts.
 */

export interface WordChange { i: number; from: string; to: string }
export interface StoredWord { text: string; original?: string | null }
export interface WordNow { i: number; text: string; original?: string }

export interface WordMerge {
  /** Words to write: their new text and the first text speech-to-text gave (absent when back to it). */
  apply: WordNow[];
  /** Words someone else changed first: what is stored now. */
  skipped: WordNow[];
  /** Words that already say what was asked. */
  same: WordNow[];
}

const now = (i: number, w: StoredWord): WordNow => ({ i, text: w.text, ...(w.original ? { original: w.original } : {}) });

export function mergeWordChanges(words: ReadonlyArray<StoredWord>, changes: ReadonlyArray<WordChange>): WordMerge {
  const out: WordMerge = { apply: [], skipped: [], same: [] };
  const seen = new Set<number>();
  for (const c of changes) {
    const w = words[c.i];
    if (!w || seen.has(c.i)) continue;
    seen.add(c.i);
    if (w.text === c.to) { out.same.push(now(c.i, w)); continue; }
    if (w.text !== c.from) { out.skipped.push(now(c.i, w)); continue; }
    const original = w.original ?? w.text;
    out.apply.push({ i: c.i, text: c.to, ...(c.to === original ? {} : { original }) });
  }
  return out;
}

/** The Mongo update that writes `apply` (one positional $set or $unset per word). */
export function wordUpdate(apply: ReadonlyArray<WordNow>): { $set: Record<string, string>; $unset: Record<string, ''> } {
  const $set: Record<string, string> = {};
  const $unset: Record<string, ''> = {};
  for (const w of apply) {
    $set[`words.${w.i}.text`] = w.text;
    if (w.original) $set[`words.${w.i}.original`] = w.original; else $unset[`words.${w.i}.original`] = '';
  }
  return { $set, $unset };
}
