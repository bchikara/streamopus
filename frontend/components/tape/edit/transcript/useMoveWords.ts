'use client';

import { useRef } from 'react';
import type { EditDoc } from '@/lib/edit/doc';
import type { TextOptions, TextWord } from '@/lib/edit/text';
import { cutWords, moveWords, pasteWords, type HeldWords } from '@/lib/edit/textMove';
import { expandToSentence, type Turn, type WordRange } from '@/lib/edit/textSearch';
import { moveTurn, stepTurn, wholeTurn } from '@/lib/edit/turnMove';

/**
 * Rearranging the edit from its transcript (lib/edit/textMove.ts): drag the
 * selection, Cut and Paste (Descript, Riverside), or Alt+Shift+Up/Down to move
 * the selected words past the sentence before or after them. Each is one undo
 * step. A paragraph moves whole by its grip or, selected whole, with
 * Alt+Shift+Up/Down (lib/edit/turnMove.ts). Copy puts the text on the clipboard only: a moment cannot be pasted
 * twice, because each moment of a take plays once in an edit (so the
 * transcript can always show, word by word, what is kept).
 */

interface Args {
  words: ReadonlyArray<TextWord>;
  turns: ReadonlyArray<Turn>;
  doc: EditDoc;
  opts: TextOptions;
  range: WordRange | null;
  /** Where Paste goes with nothing selected: the word at the playhead. */
  fallback: number;
  onChange: (next: EditDoc, label: string) => void;
  say: (text: string) => void;
}

const NO_REPEAT = 'Nothing is cut yet. Cut words (Cmd+X) to move them, then paste where they should play. A moment cannot be pasted twice: each moment of a take plays once in an edit.';

export function useMoveWords({ words, turns, doc, opts, range, fallback, onChange, say }: Args) {
  const held = useRef<HeldWords | null>(null);
  const move = (target: number) => {
    if (!range) return;
    const r = moveWords(doc, words, range.from, range.to, target, opts);
    if (!r.ok) { say(r.message); return; }
    onChange(r.doc, r.label);
    say(`${r.label}. Undo puts them back.`);
  };
  const cut = () => {
    if (!range) return;
    const r = cutWords(doc, words, range.from, range.to, opts);
    if (!r.ok) { say(r.message); return; }
    held.current = r.held;
    onChange(r.doc, r.label);
    say(`${r.label}. Click where they should play and paste (Cmd+V).`);
  };
  const paste = () => {
    const h = held.current;
    if (!h) { say(NO_REPEAT); return; }
    const target = range ? range.from : Math.max(0, fallback);
    const r = pasteWords(doc, h, words, target);
    if (!r.ok) { say(r.message); return; }
    held.current = null;
    onChange(r.doc, r.label);
    say(`${r.label}. Undo takes them out again.`);
  };
  const done = (r: ReturnType<typeof moveTurn>) => {
    if (!r.ok) { say(r.message); return; }
    onChange(r.doc, r.label);
    say(`${r.label}. Undo puts it back.`);
  };
  /** Paragraph `i` dragged by its grip and dropped before paragraph `k` (the count: after the last). */
  const moveParagraph = (i: number, k: number) => done(moveTurn(doc, words, turns, i, k, opts));
  /** Before the sentence that comes before the selection, or after the one that follows it (in the order they were said); a whole paragraph selected moves by paragraphs. */
  const nudge = (dir: -1 | 1) => {
    if (!range) return;
    const whole = wholeTurn(turns, range.from, range.to);
    if (whole >= 0) { done(stepTurn(doc, words, turns, whole, dir, opts)); return; }
    if (dir < 0 && range.from === 0) { say('These are the first words.'); return; }
    if (dir > 0 && range.to >= words.length - 1) { say('These are the last words.'); return; }
    move(dir < 0 ? expandToSentence(words, range.from - 1, range.from - 1).from : expandToSentence(words, range.to + 1, range.to + 1).to + 1);
  };
  return { move, cut, paste, nudge, moveParagraph };
}
