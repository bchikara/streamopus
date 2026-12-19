'use client';

import { memo, type ReactNode } from 'react';
import { CornerDownRight, GripVertical, X } from 'lucide-react';
import { KEPT, PARTIAL, REMOVED, type TextWord } from '@/lib/edit/text';
import type { Turn, WordRange } from '@/lib/edit/textSearch';
import { timecode } from '@/lib/edit/timeline';
import { SOURCE_STRIDE } from '@/lib/edit/doc';
import { FOCUS } from '@/components/tape/ui';
import { wordId } from './useWordScroll';
import type { PeerHint } from '@/lib/edit/collabView';

/**
 * One speaker turn: who, when, and the words. Removed words stay where they
 * were said, struck through and grey (Descript, Riverside), so a cut is
 * always visible and one click from coming back. With fillers shown, each
 * filler is dimmed and underlined with a small remove button after it
 * (Descript's "Show filler words"); the speaker's name is a button that
 * renames them everywhere (Otter, Descript). The grip at the start of the
 * header drags the whole paragraph (useTurnDrag.ts; Descript's and Notion's
 * block handles), shown on hover and while the paragraph is selected. Clicks on those buttons reach
 * TranscriptView through data attributes, so this row stays memoised.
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
  /** Where moved words would land while dragging (before this word index; the word count is after the last word), or -1. */
  drop: number;
  /** Words where the play order leaves the take's order, with the edited time they play at (lib/edit/textMove.ts playJumps). */
  jumps: ReadonlyMap<number, number>;
  /** Word index to the first word of its filler (-1: none), when fillers are shown (useFillers.ts); null when hidden. */
  fillers: Int32Array | null;
  /** Per word: 1 an earlier retake attempt (struck through as a preview), 2 the attempt kept; null when none are shown. */
  retakes: Uint8Array | null;
  /** The speaker label can be clicked to rename (TextFixes.tsx). */
  renamable: boolean;
  /** Others working in this paragraph (collab-coediting phase 2): a bar and their name in their colour. */
  hints?: ReadonlyArray<PeerHint>;
}

const inAny = (ranges: ReadonlyArray<WordRange>, i: number) => ranges.some((m) => i >= m.from && i <= m.to);

function wordClass(p: TurnRowProps, i: number): string {
  const removed = p.state[i] === REMOVED;
  const selected = i >= p.selFrom && i <= p.selTo;
  const isCurrent = p.current !== null && i >= p.current.from && i <= p.current.to;
  // Two or more selected words can be dragged to move them (useWordPointer.ts).
  let c = `${selected && p.selTo > p.selFrom ? 'cursor-grab' : 'cursor-pointer'} rounded-[3px] py-[2px] transition-none `;
  if (selected) c += removed ? 'bg-[#E4F59A] ' : 'bg-[#C7F000] ';
  else if (isCurrent) c += 'bg-[#FFD84D] ';
  else if (inAny(p.matches, i)) c += 'bg-[#FFF1B3] ';
  else if (i === p.active && !removed) c += 'bg-black text-white ';
  else c += 'hover:bg-[#E9EBEE] ';
  if (removed) c += `line-through decoration-[1.5px] ${selected ? 'text-[#5B6068]' : 'text-[#6B6F76]'} `;
  else if (p.state[i] === PARTIAL) c += 'underline decoration-dotted decoration-[#9AA0A8] underline-offset-4 ';
  else if (p.retakes && p.retakes[i] === 1) c += `${selected ? '' : 'bg-[#F6F7F8] text-[#6B6F76] '}line-through decoration-dashed decoration-[1.5px] `;
  else if (p.retakes && p.retakes[i] === 2) c += 'underline decoration-[#C7F000] decoration-[3px] underline-offset-[5px] ';
  else if (p.fillers && p.fillers[i] >= 0) c += `${selected ? '' : 'text-[#6B6F76] '}underline decoration-wavy decoration-[#B9BEC5] underline-offset-[5px] `;
  if (i === p.cursor) c += 'group-focus-visible:outline group-focus-visible:outline-2 group-focus-visible:outline-black ';
  // The drop caret: a black bar on the side the moved words will land, drawn without moving the text.
  if (p.drop === i) c += 'shadow-[-3px_0_0_0_#000] ';
  else if (p.drop === p.words.length && i === p.words.length - 1) c += 'shadow-[3px_0_0_0_#000] ';
  return c;
}

function TurnRowInner(p: TurnRowProps) {
  const out: ReactNode[] = [];
  for (let i = p.turn.from; i <= p.turn.to; i++) {
    const w = p.words[i];
    const removed = p.state[i] !== KEPT && p.state[i] !== PARTIAL;
    const Tag = removed ? 'del' : 'span';
    const jump = p.jumps.get(i);
    // Where the play order leaves the take's order (a moved sentence): the time it plays at, so the text never hides a rearrangement.
    if (jump !== undefined) out.push(<span key={`j${i}`} data-testid="transcript-jump" title={`Plays at ${timecode(jump)} in the edit`} className="mr-1 inline-flex select-none items-center gap-0.5 rounded-full bg-[#F6F7F8] px-1.5 align-[2px] text-[11px] font-medium tabular-nums text-[#4A4E55] ring-1 ring-[#E3E5E8]"><CornerDownRight size={10} aria-hidden />{timecode(jump)}</span>);
    const filler = p.fillers ? p.fillers[i] : -1;
    out.push(<Tag key={i} id={wordId(p.uid, i)} data-w={i} data-state={removed ? 'removed' : p.state[i] === PARTIAL ? 'partial' : 'kept'} data-active={i === p.active || undefined} data-filler={filler >= 0 || undefined} data-retake={p.retakes?.[i] === 1 ? 'earlier' : p.retakes?.[i] === 2 ? 'kept' : undefined} className={wordClass(p, i)}>{w.text.trim()}{filler >= 0 && !removed && (i + 1 > p.turn.to || p.fillers?.[i + 1] !== filler) ? '' : ' '}</Tag>);
    // After the last word of a kept filler: one click cuts it (the edit's own undo brings it back).
    if (filler >= 0 && !removed && (i + 1 > p.turn.to || p.fillers?.[i + 1] !== filler)) out.push(<span key={`f${i}`}><button type="button" data-filler-x={filler} data-testid="filler-remove" aria-label={`Remove filler “${p.words.slice(filler, i + 1).map((x) => x.text.trim()).join(' ')}”`} title="Remove this filler" className={`relative mx-0.5 inline-grid size-4 place-items-center rounded-full align-[1px] text-[#6B6F76] ring-1 ring-[#D5D8DC] before:absolute before:-inset-1 before:content-[''] hover:bg-black hover:text-white hover:ring-black ${FOCUS}`}><X size={10} aria-hidden /></button>{' '}</span>);
  }
  return (
    <div ref={p.measure} data-row={p.row} data-testid="transcript-turn" className="group/turn absolute left-0 right-0 px-4 pb-3.5" style={{ top: p.top }}>
      {/* Someone else is here (Google Docs' coloured caret, at the grain of a paragraph): a bar at the edge in their colour. */}
      {p.hints?.length ? <span aria-hidden className="absolute bottom-3.5 left-1 top-0 w-[3px] rounded-full" style={{ backgroundColor: p.hints[0].color }} /> : null}
      <p className="relative mb-0.5 flex select-none items-baseline gap-2 text-[12px] text-[#6B6F76]">
        <span data-turn-grab={p.row} data-testid="transcript-turn-grip" role="button" aria-label="Drag to move this paragraph" title="Drag to move this paragraph (or select it and press Alt+Shift+Up or Down)"
          className={`absolute -left-4 top-0 grid h-5 w-4 cursor-grab place-items-center rounded-[4px] text-[#6B6F76] hover:bg-[#E9EBEE] hover:text-black active:cursor-grabbing ${p.selFrom === p.turn.from && p.selTo === p.turn.to ? 'opacity-100' : 'opacity-0 group-hover/turn:opacity-100'}`}>
          <GripVertical size={14} aria-hidden />
        </span>
        {p.name && (p.renamable
          ? <button type="button" data-speaker-at={p.turn.from} data-testid="transcript-speaker" title="Rename this speaker" className="-mx-1 rounded-[6px] px-1 font-semibold text-black hover:bg-[#E9EBEE] hover:underline">{p.name}</button>
          : <span className="font-semibold text-black">{p.name}</span>)}
        {/* An added source's words sit on its own slot of the source axis: shown at the time inside that source. */}<span className="tabular-nums">{timecode(p.turn.start % SOURCE_STRIDE)}</span>
        {p.hints?.map((h) => <span key={h.cid} data-testid="transcript-peer" data-name={h.name} className="rounded-[4px] px-1 text-[10px] font-semibold leading-[14px] text-white" style={{ backgroundColor: h.color }}>{h.name.trim().split(/\s+/)[0]}<span className="sr-only"> is here</span></span>)}
      </p>
      <p className="text-[15px] leading-[1.75] text-black">{out}</p>
    </div>
  );
}

export const TurnRow = memo(TurnRowInner);
