'use client';

import { useEffect, useRef, useState } from 'react';
import { sameWords } from '@/lib/edit/captionFixes';
import { BTN_PRIMARY_SM, BTN_SECONDARY, INPUT } from '@/components/tape/ui';
import type { TakeWord } from './takeWords';

/**
 * Fixing one word of a caption, inline under its line (Descript's and
 * Riverside's "Correct" in the script; Riverside's "Correct all" for a name
 * heard wrong every time). The text goes to the take's transcript, so every
 * edit and download shows it; emoji are fine. The same place holds the
 * word's caption fixes: new line, new caption, hide.
 */

export interface WordFixActions {
  fix: (i: number, text: string, all: boolean) => void;
  newLine: (i: number) => void;
  newCue: (i: number) => void;
  hideWord: (i: number) => void;
  close: () => void;
}

const SMALL = '!px-3 !py-1 !text-[12px]';

/** `first`: the word starts its caption; `lineStart`: it starts a line. */
export function WordFix({ words, i, first, lineStart, a }: { words: ReadonlyArray<TakeWord>; i: number; first: boolean; lineStart: boolean; a: WordFixActions }) {
  const [text, setText] = useState(words[i]?.text.trim() ?? '');
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => { input.current?.focus(); input.current?.select(); }, []);
  const same = sameWords(words, i).length;
  const changed = text.trim() !== '' && text.trim() !== words[i]?.text.trim();
  const original = words[i]?.original;
  return (
    <div data-testid="caption-word-fix" className="mt-2 space-y-2 rounded-[12px] border-[1.5px] border-black bg-white p-2" onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); a.close(); } }}>
      <form className="flex gap-1.5" onSubmit={(e) => { e.preventDefault(); if (changed) a.fix(i, text, false); }}>
        <input ref={input} aria-label="Correct the word" value={text} maxLength={60} onChange={(e) => setText(e.target.value)} className={`${INPUT} !rounded-[10px] !px-2 !py-1.5 !text-[14px]`} />
        <button type="submit" disabled={!changed} className={`${BTN_PRIMARY_SM} ${SMALL}`}>Fix</button>
      </form>
      {same > 1 && <button type="button" disabled={!changed} onClick={() => a.fix(i, text, true)} className={`${BTN_SECONDARY} ${SMALL} w-full`}>Fix all {same}</button>}
      {original && <p className="text-[12px] text-[#4A4E55]">Heard as “{original}”.</p>}
      <div className="flex flex-wrap gap-1.5">
        {!lineStart && <button type="button" onClick={() => a.newLine(i)} className={`${BTN_SECONDARY} ${SMALL}`}>New line here</button>}
        {!first && <button type="button" onClick={() => a.newCue(i)} className={`${BTN_SECONDARY} ${SMALL}`}>New caption here</button>}
        <button type="button" onClick={() => a.hideWord(i)} className={`${BTN_SECONDARY} ${SMALL}`}>Hide word</button>
      </div>
    </div>
  );
}
