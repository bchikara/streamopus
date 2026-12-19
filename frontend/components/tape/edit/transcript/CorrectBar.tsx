'use client';

import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import { BTN_PRIMARY_SM, BTN_SECONDARY, FOCUS, INPUT } from '@/components/tape/ui';

/**
 * Fixing how a misheard word is spelled, without touching its timing:
 * Descript's "Correct" (Cmd+Shift+C on a selection) and Riverside's "Correct
 * text" edit the words but never the media, unlike typing over or deleting
 * text, which cuts. Enter saves this word, Escape cancels; "Correct all"
 * names how many words say the same before it changes any of them (Otter's
 * "apply to all" shows the count the same way).
 */

export interface CorrectBarProps {
  /** The word as it reads now. */
  word: string;
  /** How many words say the same (this one included), for Correct all. */
  same: number;
  busy?: boolean;
  onSave: (typed: string, all: boolean) => void;
  onCancel: () => void;
}

const MAX_WORD_CHARS = 60;

export function CorrectBar({ word, same, busy, onSave, onCancel }: CorrectBarProps) {
  const uid = useId();
  const [typed, setTyped] = useState(word.trim());
  const input = useRef<HTMLInputElement | null>(null);
  useEffect(() => { input.current?.focus(); input.current?.select(); }, []);
  const clean = typed.replace(/\s+/g, ' ').trim();
  const changed = clean.length > 0 && clean !== word.trim();
  const save = (all: boolean) => { if (changed && !busy) onSave(clean, all); };
  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') { e.preventDefault(); save(false); }
    else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); onCancel(); }
  };
  return (
    <div data-testid="correct-bar" className="space-y-2 border-t border-[#E3E5E8] bg-white p-2.5">
      <label className="block text-[12px] font-medium text-[#4A4E55]" htmlFor={`${uid}-word`}>
        Correct the spelling. The timing stays; nothing is cut.
      </label>
      <input id={`${uid}-word`} ref={input} data-testid="correct-input" value={typed} maxLength={MAX_WORD_CHARS} onChange={(e) => setTyped(e.target.value)} onKeyDown={onKeyDown} className={`${INPUT} !py-1.5 !text-[14px]`} aria-describedby={`${uid}-keys`} />
      <p id={`${uid}-keys`} className="sr-only">Enter saves this word, Escape cancels.</p>
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" data-testid="correct-save" disabled={!changed || busy} onClick={() => save(false)} className={`${BTN_PRIMARY_SM} !px-3 !text-[13px]`}>Correct</button>
        {same > 1 && (
          <button type="button" data-testid="correct-all" disabled={!changed || busy} onClick={() => save(true)} className={`${BTN_SECONDARY} !px-3 !py-1.5 !text-[13px]`}>
            Correct all {same} “{word.trim()}”{changed ? ` to “${clean}”` : ''}
          </button>
        )}
        <button type="button" onClick={onCancel} className={`ml-auto rounded-full px-2 py-1 text-[13px] text-[#4A4E55] hover:bg-[#F6F7F8] ${FOCUS}`}>Cancel</button>
      </div>
    </div>
  );
}
