'use client';

import { memo, type ReactNode } from 'react';
import { KEPT, PARTIAL, REMOVED, type TextWord } from '@/lib/edit/text';
import type { Turn, WordRange } from '@/lib/edit/textSearch';
import { timecode } from '@/lib/edit/timeline';
import { SOURCE_STRIDE } from '@/lib/edit/doc';
import { wordId } from './useWordScroll';

/**
 * One speaker turn: who, when, and the words. Removed words stay where they
 * were said, struck through and grey (Descript, Riverside), so a cut is
 * always visible and one click from coming back.
 */

export interface TurnRowProps {
  turn: Turn;
  row: number;
  top: number;
  words: ReadonlyArray<TextWord>;
  state: Uint8Array;
  uid: string;
  name: string | null;
  /** The word at the playhead, or -1 when it is not in this turn. */
  active: number;
  /** Selection, already cut down to this turn; -1 when none of it is here. */
  selFrom: number;
  selTo: number;
  cursor: number;
  /** Search matches that touch this turn, and which one is the current one. */
  matches: ReadonlyArray<WordRange>;
  current: WordRange | null;
  measure: (el: HTMLElement | null) => void;
}

const inAny = (ranges: ReadonlyArray<WordRange>, i: number) => ranges.some((m) => i >= m.from && i <= m.to);

function wordClass(p: TurnRowProps, i: number): string {
  const removed = p.state[i] === REMOVED;
  const selected = i >= p.selFrom && i <= p.selTo;
  const isCurrent = p.current !== null && i >= p.current.from && i <= p.current.to;
  let c = 'cursor-pointer rounded-[3px] py-[2px] transition-none ';
  if (selected) c += removed ? 'bg-[#E4F59A] ' : 'bg-[#C7F000] ';
  else if (isCurrent) c += 'bg-[#FFD84D] ';
  else if (inAny(p.matches, i)) c += 'bg-[#FFF1B3] ';
  else if (i === p.active && !removed) c += 'bg-black text-white ';
  else c += 'hover:bg-[#E9EBEE] ';
  if (removed) c += `line-through decoration-[1.5px] ${selected ? 'text-[#5B6068]' : 'text-[#9AA0A8]'} `;
  else if (p.state[i] === PARTIAL) c += 'underline decoration-dotted decoration-[#9AA0A8] underline-offset-4 ';
  if (i === p.cursor) c += 'group-focus-visible:outline group-focus-visible:outline-2 group-focus-visible:outline-black ';
  return c;
}

function TurnRowInner(p: TurnRowProps) {
  const out: ReactNode[] = [];
  for (let i = p.turn.from; i <= p.turn.to; i++) {
    const w = p.words[i];
    const removed = p.state[i] !== KEPT && p.state[i] !== PARTIAL;
    const Tag = removed ? 'del' : 'span';
    out.push(<Tag key={i} id={wordId(p.uid, i)} data-w={i} data-state={removed ? 'removed' : p.state[i] === PARTIAL ? 'partial' : 'kept'} data-active={i === p.active || undefined} className={wordClass(p, i)}>{w.text.trim()} </Tag>);
  }
  return (
    <div ref={p.measure} data-row={p.row} data-testid="transcript-turn" className="absolute left-0 right-0 px-4 pb-3.5" style={{ top: p.top }}>
      <p className="mb-0.5 flex select-none items-baseline gap-2 text-[12px] text-[#6B6F76]">
        {p.name && <span className="font-semibold text-black">{p.name}</span>}
        {/* An added source's words sit on its own slot of the source axis: shown at the time inside that source. */}<span className="tabular-nums">{timecode(p.turn.start % SOURCE_STRIDE)}</span>
      </p>
      <p className="text-[15px] leading-[1.75] text-black">{out}</p>
    </div>
  );
}

export const TurnRow = memo(TurnRowInner);
