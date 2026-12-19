import type { KeyboardEvent } from 'react';
import { wordUnder } from './useWordPointer';
import { wordId } from './useWordScroll';

/**
 * The transcript's keys. Returns true when the key was used, so the caller
 * stops it there: the editor's own shortcuts (frame step on the arrows,
 * delete clip on Backspace) must not also fire. Everything else, Space and
 * undo included, is left for the editor.
 */

export interface KeyContext {
  uid: string;
  count: number;
  /** The cursor word, or -1. */
  cursor: number;
  /** Where to start from when there is no cursor (the playhead word, or 0). */
  fallback: number;
  /** First and last word of the cursor's turn. */
  turn: { from: number; to: number };
  hasSelection: boolean;
  moveTo: (i: number, extend: boolean) => void;
  selectAll: () => void;
  clear: () => void;
  seek: (i: number) => void;
  remove: () => void;
  restore: () => void;
  copy: () => void;
  find: () => void;
  /** Cut the selected words to move them; Paste puts them before the cursor word. */
  cut: () => void;
  paste: () => void;
  /** The word at the end (1) or start (-1) of the sentence from word `i` (lib/edit/textMove.ts sentenceStep). */
  sentence: (i: number, dir: -1 | 1) => number;
  /** Alt+Shift+Up/Down: move the selected words before the previous sentence or after the next one. */
  nudge: (dir: -1 | 1) => void;
}

/** The word one line up or down, by where it is on screen. */
function lineFrom(uid: string, i: number, dir: -1 | 1): number {
  const el = document.getElementById(wordId(uid, i));
  if (!el) return i + dir * 10;
  const r = el.getBoundingClientRect();
  for (const reach of [1, 2.1, 3.6]) {
    const hit = wordUnder(r.left + Math.min(r.width / 2, 12), r.top + r.height / 2 + dir * r.height * reach);
    if (hit >= 0 && hit !== i) return hit;
  }
  return i + dir * 10;
}

/**
 * Cmd/Ctrl keys. Cmd+arrows go by sentence (with Shift they select), Cmd+Up and Down
 * by paragraph: the keyboard text editors use for bigger steps, so a whole
 * sentence is selected without the mouse and the selection is exactly its words.
 */
function withModifier(e: KeyboardEvent, key: string, c: KeyContext): boolean {
  const at = c.cursor >= 0 ? c.cursor : c.fallback;
  if (key === 'a') c.selectAll();
  else if (key === 'c') c.copy();
  else if (key === 'x') c.cut();
  else if (key === 'v') c.paste();
  else if (key === 'f') c.find();
  else if (key === 'ArrowRight') c.moveTo(c.sentence(at, 1), e.shiftKey);
  else if (key === 'ArrowLeft') c.moveTo(c.sentence(at, -1), e.shiftKey);
  else if (key === 'ArrowDown') c.moveTo(at < c.turn.to ? c.turn.to : at + 1, e.shiftKey);
  else if (key === 'ArrowUp') c.moveTo(at > c.turn.from ? c.turn.from : at - 1, e.shiftKey);
  else return false;
  return true;
}

export function handleWordKey(e: KeyboardEvent, c: KeyContext): boolean {
  if (c.count === 0) return false;
  const key = e.key.length === 1 ? e.key.toLowerCase() : e.key;
  if (e.metaKey || e.ctrlKey) return withModifier(e, key, c);
  if (e.altKey && e.shiftKey && (key === 'ArrowUp' || key === 'ArrowDown')) { if (c.hasSelection) c.nudge(key === 'ArrowUp' ? -1 : 1); return c.hasSelection; }
  if (e.altKey) return false;
  const at = c.cursor >= 0 ? c.cursor : c.fallback;
  switch (key) {
    case 'ArrowRight': c.moveTo(c.cursor < 0 ? at : at + 1, e.shiftKey); return true;
    case 'ArrowLeft': c.moveTo(c.cursor < 0 ? at : at - 1, e.shiftKey); return true;
    case 'ArrowDown': c.moveTo(lineFrom(c.uid, at, 1), e.shiftKey); return true;
    case 'ArrowUp': c.moveTo(lineFrom(c.uid, at, -1), e.shiftKey); return true;
    case 'Home': c.moveTo(c.turn.from, e.shiftKey); return true;
    case 'End': c.moveTo(c.turn.to, e.shiftKey); return true;
    case 'Enter': c.seek(at); return true;
    case 'Backspace': case 'Delete': c.remove(); return true;
    case 'r': c.restore(); return true;
    case '/': c.find(); return true;
    case 'Escape': if (c.hasSelection) { c.clear(); return true; } return false;
    default: return false;
  }
}
