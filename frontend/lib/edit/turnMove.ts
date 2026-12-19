/**
 * Moving a whole paragraph (a speaker turn, lib/edit/textSearch.ts toTurns) of the transcript: its
 * media moves with it, exactly as dragging its selected words would (lib/edit/textMove.ts moveWords),
 * so every rule there holds: cut edges in the silence, nothing clipped, the edit as long as before,
 * anything anchored to source time going along, works between sources. One undo step.
 *
 * Research (Descript's paragraph drag handle, Notion and Google Docs block handles, Riverside's
 * "drag a paragraph"): a grip beside each paragraph drags the whole block, a line between blocks shows
 * where it lands, and the keyboard moves the block one place up or down (Alt+Shift+Up/Down, the
 * shortcut text editors use to move a line or block).
 *
 * The transcript is always shown in the order things were said. A drop is between paragraphs as shown;
 * a keyboard step goes by the order they PLAY in, so pressing it again keeps moving the same way.
 * Checked by lib/edit/__checks__/turn-move.check.mjs.
 */

import type { EditDoc } from './doc';
import { mapWords, MAX_EDIT_CLIPS, REMOVED, type TextOptions, type TextWord, type WordMap } from './text';
import { moveSpan, moveStretch, moveWords, type TextEditResult } from './textMove';
import type { Turn } from './textSearch';

const paragraph = (r: TextEditResult): TextEditResult => (r.ok ? { ...r, label: `Moved a paragraph (${r.label.replace(/^Moved /, '')})` } : r);

/** Where a paragraph dropped before paragraph `k` lands: before its first word (`k` = the count: after the last word). */
export const turnTarget = (turns: ReadonlyArray<Turn>, words: ReadonlyArray<TextWord>, k: number): number => (k >= turns.length ? words.length : turns[Math.max(0, k)].from);

/** True when dropping paragraph `i` before paragraph `k` leaves it where it is shown (just above or below itself). */
export const sameSpot = (i: number, k: number): boolean => k === i || k === i + 1;

/** Paragraph `i` plays just before paragraph `k` (`k` = the count: after the last one). */
export function moveTurn(doc: EditDoc, words: ReadonlyArray<TextWord>, turns: ReadonlyArray<Turn>, i: number, k: number, opts?: TextOptions): TextEditResult {
  const t = turns[i];
  if (!t) return { ok: false, message: 'Pick a paragraph to move.' };
  if (k < 0 || k > turns.length) return { ok: false, message: 'Drop it between two paragraphs.' };
  return paragraph(moveWords(doc, words, t.from, t.to, turnTarget(turns, words, k), opts));
}

/** The paragraphs that play, in the order they play (by their first kept word). */
export function playOrder(turns: ReadonlyArray<Turn>, map: WordMap): number[] {
  const firstKept = (t: Turn): number => { for (let w = t.from; w <= t.to; w++) if (map.state[w] !== REMOVED) return map.edited[w]; return Number.NaN; };
  return turns.map((t, i) => ({ i, at: firstKept(t) })).filter((x) => !Number.isNaN(x.at)).sort((a, b) => a.at - b.at).map((x) => x.i);
}

/** Just inside the other paragraph's side of an edge two paragraphs share in the take. */
const NUDGE_SEC = 0.002;

/**
 * Alt+Shift+Up/Down on a whole paragraph: it goes just before (dir -1) or after (dir 1) the paragraph
 * that plays before or after it now, placed by where that paragraph's media is in the play order (not
 * by the take's order, which a move may already have left).
 */
export function stepTurn(doc: EditDoc, words: ReadonlyArray<TextWord>, turns: ReadonlyArray<Turn>, i: number, dir: -1 | 1, opts?: TextOptions): TextEditResult {
  const map = mapWords(words, doc);
  const order = playOrder(turns, map);
  const at = order.indexOf(i);
  if (at < 0) return { ok: false, message: 'This paragraph is cut from the edit. Restore it first.' };
  const j = order[at + dir];
  if (j === undefined) return { ok: false, message: dir < 0 ? 'This paragraph already plays first.' : 'This paragraph already plays last.' };
  const mine = moveSpan(doc, words, map, turns[i].from, turns[i].to, opts);
  const theirs = moveSpan(doc, words, map, turns[j].from, turns[j].to, opts);
  if (!mine || !theirs) return { ok: false, message: 'This paragraph is cut from the edit. Restore it first.' };
  const edge = dir < 0 ? theirs.start : theirs.end;
  // Neighbours in the take share an edge: just inside the other paragraph's side, it lands at that clip's edge.
  const next = moveStretch(doc, mine.start, mine.end, edge) ?? moveStretch(doc, mine.start, mine.end, edge + (dir < 0 ? NUDGE_SEC : -NUDGE_SEC));
  if (!next) return { ok: false, message: 'It already plays there.' };
  if (next.clips.length > MAX_EDIT_CLIPS) return { ok: false, message: 'This edit has as many cuts as it can hold.' };
  return { ok: true, doc: next, label: `Moved a paragraph ${dir < 0 ? 'up' : 'down'}` };
}

/** The paragraph a selection is exactly (its first to its last word), or -1. */
export function wholeTurn(turns: ReadonlyArray<Turn>, from: number, to: number): number {
  const a = Math.min(from, to);
  const b = Math.max(from, to);
  return turns.findIndex((t) => t.from === a && t.to === b);
}
