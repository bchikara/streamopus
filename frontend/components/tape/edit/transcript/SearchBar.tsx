'use client';

import { ChevronDown, ChevronUp, Search, X } from 'lucide-react';
import type { RefObject } from 'react';
import { FOCUS } from '@/components/tape/ui';

/**
 * Find in the transcript: the browser's find bar, in place (count, next,
 * previous, Enter and Shift+Enter, Escape clears). The browser's own find
 * cannot see a long transcript, because only the part on screen is in the page.
 */

interface Props {
  input: RefObject<HTMLInputElement | null>;
  query: string;
  onQuery: (q: string) => void;
  count: number;
  /** Which match is shown, from 0; -1 when there is none. */
  at: number;
  onStep: (dir: -1 | 1) => void;
  onLeave: () => void;
}

const STEP = `grid h-7 w-7 shrink-0 place-items-center rounded-full hover:bg-[#F1F2F4] disabled:opacity-40 ${FOCUS}`;

export function SearchBar({ input, query, onQuery, count, at, onStep, onLeave }: Props) {
  const has = query.trim().length > 0;
  return (
    <div role="search" className="flex items-center gap-1 rounded-[12px] border-[1.5px] border-black bg-white pl-2.5 pr-1 focus-within:shadow-[0_0_0_3px_#C7F000]">
      <Search size={14} aria-hidden className="shrink-0 text-[#6B6F76]" />
      <input ref={input} type="search" value={query} placeholder="Find in transcript" aria-label="Find in transcript" autoComplete="off" spellCheck={false}
        onChange={(e) => onQuery(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') { e.preventDefault(); onStep(e.shiftKey ? -1 : 1); }
          if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); if (has) onQuery(''); else onLeave(); }
        }}
        className="min-w-0 flex-1 bg-transparent py-2 text-[14px] outline-none placeholder:text-[#9AA0A8] [&::-webkit-search-cancel-button]:hidden" />
      {has && (
        <>
          <span role="status" data-testid="transcript-match-count" className="shrink-0 whitespace-nowrap text-[12px] tabular-nums text-[#4A4E55]">{count === 0 ? 'No matches' : `${at + 1} of ${count}`}</span>
          <button type="button" aria-label="Previous match" title="Previous (Shift+Enter)" disabled={count === 0} onClick={() => onStep(-1)} className={STEP}><ChevronUp size={15} aria-hidden /></button>
          <button type="button" aria-label="Next match" title="Next (Enter)" disabled={count === 0} onClick={() => onStep(1)} className={STEP}><ChevronDown size={15} aria-hidden /></button>
          <button type="button" aria-label="Clear search" onClick={() => { onQuery(''); input.current?.focus(); }} className={STEP}><X size={14} aria-hidden /></button>
        </>
      )}
    </div>
  );
}
