'use client';

import { CaseSensitive, ChevronDown, ChevronRight, ChevronUp, Search, WholeWord, X } from 'lucide-react';
import { useState, type RefObject } from 'react';
import { BTN_SECONDARY, FOCUS } from '@/components/tape/ui';
import type { FindState } from './useFind';

/**
 * Find and replace in the transcript, in place above the text.
 *
 * Pattern: the find bar of VS Code and Google Docs (one line: query, Match
 * case and Whole words toggles, "3 of 12", previous and next; a chevron opens
 * the Replace line) with Descript's Search in script actions: Replace corrects
 * the transcript's spelling without touching the media (Descript's "Correct",
 * Riverside's "Correct all"), Remove all cuts every match from the edit. Remove
 * all opens a review list first, because Premiere's one-click "Delete all"
 * is what its users blame for cutting things they meant to keep. Nothing
 * blocks: results show in the text as highlights, the outcome in the
 * transcript's status line, and every change has an undo.
 * The browser's own find cannot see a long transcript, because only the part
 * on screen is in the page.
 */

interface Props {
  find: FindState;
  input: RefObject<HTMLInputElement | null>;
  onLeave: () => void;
  onReview: () => void;
}

const ICON = `grid h-7 w-7 shrink-0 place-items-center rounded-full hover:bg-[#F1F2F4] disabled:opacity-40 ${FOCUS}`;
const TOGGLE = `grid h-7 w-7 shrink-0 place-items-center rounded-full hover:bg-[#F1F2F4] aria-pressed:bg-black aria-pressed:text-white ${FOCUS}`;
const SMALL = `${BTN_SECONDARY} !px-3 !py-1 !text-[12px]`;

export function FindBar({ find, input, onLeave, onReview }: Props) {
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState('');
  const has = find.query.trim().length > 0;
  const count = find.matches.length;
  return (
    <div className="space-y-1.5" data-testid="transcript-find">
      <div role="search" className="flex items-center gap-0.5 rounded-[12px] border-[1.5px] border-black bg-white pl-1 pr-1 focus-within:shadow-[0_0_0_3px_#C7F000] focus-within:outline focus-within:outline-2 focus-within:outline-offset-[3px] focus-within:outline-black">
        <button type="button" aria-label={open ? 'Hide replace' : 'Show replace'} aria-expanded={open} title="Replace" onClick={() => setOpen((v) => !v)} className={ICON}>
          {open ? <ChevronDown size={14} aria-hidden /> : <ChevronRight size={14} aria-hidden />}
        </button>
        <Search size={14} aria-hidden className="shrink-0 text-[#6B6F76]" />
        <input ref={input} type="search" value={find.query} placeholder="Find in transcript" aria-label="Find in transcript" autoComplete="off" spellCheck={false}
          onChange={(e) => find.onQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') { e.preventDefault(); find.step(e.shiftKey ? -1 : 1); }
            if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); if (has) find.onQuery(''); else onLeave(); }
          }}
          className="min-w-0 flex-1 bg-transparent py-2 pl-1 text-[14px] outline-none placeholder:text-[#6B6F76] [&::-webkit-search-cancel-button]:hidden" />
        {has && <span role="status" data-testid="transcript-match-count" className="shrink-0 whitespace-nowrap px-1 text-[12px] tabular-nums text-[#4A4E55]">{count === 0 ? 'No matches' : `${find.current + 1} of ${count}`}</span>}
        <button type="button" aria-label="Match case" title="Match case" aria-pressed={find.options.matchCase === true} onClick={() => find.setOption('matchCase', !find.options.matchCase)} className={TOGGLE}><CaseSensitive size={16} aria-hidden /></button>
        <button type="button" aria-label="Whole words" title="Whole words" aria-pressed={find.options.wholeWord === true} onClick={() => find.setOption('wholeWord', !find.options.wholeWord)} className={TOGGLE}><WholeWord size={16} aria-hidden /></button>
        {has && (
          <>
            <button type="button" aria-label="Previous match" title="Previous (Shift+Enter)" disabled={count === 0} onClick={() => find.step(-1)} className={ICON}><ChevronUp size={15} aria-hidden /></button>
            <button type="button" aria-label="Next match" title="Next (Enter)" disabled={count === 0} onClick={() => find.step(1)} className={ICON}><ChevronDown size={15} aria-hidden /></button>
            <button type="button" aria-label="Clear search" onClick={() => { find.onQuery(''); input.current?.focus(); }} className={ICON}><X size={14} aria-hidden /></button>
          </>
        )}
      </div>
      {open && (
        <div className="space-y-1.5" data-testid="transcript-replace">
          {find.canReplace && (
            <input type="text" value={typed} placeholder="Replace with" aria-label="Replace with" autoComplete="off" spellCheck={false}
              onChange={(e) => setTyped(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); void find.replace(typed, e.metaKey || e.ctrlKey); } if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setOpen(false); input.current?.focus(); } }}
              className="w-full rounded-[12px] border-[1.5px] border-black bg-white px-3 py-2 text-[14px] outline-none placeholder:text-[#6B6F76] focus-visible:shadow-[0_0_0_3px_#C7F000] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-[3px] focus-visible:outline-black" />
          )}
          <div className="flex flex-wrap items-center gap-1.5">
            {find.canReplace && (
              <>
                <button type="button" className={SMALL} disabled={count === 0 || find.busy || !typed.trim()} onClick={() => void find.replace(typed, false)} title="Fix the spelling of this match (Enter)">Replace</button>
                <button type="button" className={SMALL} disabled={count === 0 || find.busy || !typed.trim()} onClick={() => void find.replace(typed, true)} title="Fix the spelling of every match (Cmd+Enter)">Replace all</button>
              </>
            )}
            <button type="button" className={`${SMALL} ml-auto`} disabled={count === 0} onClick={onReview} data-testid="transcript-remove-all">Remove all…</button>
          </div>
          {find.canReplace && <p className="text-[11px] leading-snug text-[#6B6F76]">Replace fixes the words in the transcript and captions; the video stays the same. Remove all cuts them from the edit.</p>}
        </div>
      )}
    </div>
  );
}
