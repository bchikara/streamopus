'use client';

import { ChevronLeft, ChevronRight } from 'lucide-react';
import { FOCUS, KBD } from '../ui';
import {
  lengthLabel, lengthOf, nudgeFine, nudgeWord, setEdgeAt, stamp, toSentence, wordAt, wordPlace, wordsAround,
  type Edge, type Limits, type Range, type Word,
} from '@/lib/clips/adjust';

/**
 * Start and end of a clip, moved by the words that were said.
 *
 * Reference: Opus Clip (extend or trim from the transcript, a timeline for the
 * rest) and Descript (the text is the edit). The complaint users repeat most
 * about AI clips is a cut that starts or stops mid-sentence, so the main step
 * is a word, "whole sentence" is one press, and a tenth of a second is there
 * for shaving a breath.
 */

const STEP = `inline-flex h-8 items-center justify-center gap-0.5 rounded-full border-[1.5px] border-black bg-white px-2.5 text-[13px] font-medium hover:bg-[#F6F7F8] disabled:border-[#C9CDD2] disabled:text-[#9AA0A8] disabled:hover:bg-white ${FOCUS}`;

interface TrimProps { words: Word[]; range: Range; limits: Limits; locked: boolean; onRange: (next: Range) => void }

function EdgeRow({ edge, words, range, limits, locked, onRange }: TrimProps & { edge: Edge }) {
  const name = edge === 'start' ? 'Start' : 'End';
  const at = edge === 'start' ? range.startSec : range.endSec;
  const moves = {
    wordBack: nudgeWord(words, range, edge, -1, limits), wordOn: nudgeWord(words, range, edge, 1, limits),
    fineBack: nudgeFine(range, edge, -1, limits), fineOn: nudgeFine(range, edge, 1, limits),
    sentence: toSentence(words, range, edge, limits),
  };
  const go = (next: Range | null) => { if (next && !locked) onRange(next); };
  const onKey = (e: React.KeyboardEvent) => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    e.preventDefault(); e.stopPropagation();
    const back = e.key === 'ArrowLeft';
    go(e.shiftKey ? (back ? moves.fineBack : moves.fineOn) : (back ? moves.wordBack : moves.wordOn));
  };
  const off = (m: Range | null) => locked || !m;
  return (
    <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label={name}>
      <span
        role="slider" tabIndex={locked ? -1 : 0} onKeyDown={onKey} data-testid={`clip-${edge}`}
        aria-label={`${name} of the clip`} aria-valuemin={0} aria-valuemax={Math.round(limits.takeSec || range.endSec)} aria-valuenow={Math.round(at * 10) / 10} aria-valuetext={stamp(at)}
        className={`w-[104px] shrink-0 rounded-[10px] bg-[#F6F7F8] px-2 py-1 text-[13px] ${FOCUS}`}
      >
        <span className="text-[#4A4E55]">{name}</span> <span className="font-semibold tabular-nums">{stamp(at)}</span>
      </span>
      <button type="button" className={STEP} disabled={off(moves.wordBack)} onClick={() => go(moves.wordBack)} aria-label={`${name} one word earlier`}><ChevronLeft size={14} aria-hidden /> word</button>
      <button type="button" className={STEP} disabled={off(moves.wordOn)} onClick={() => go(moves.wordOn)} aria-label={`${name} one word later`}>word <ChevronRight size={14} aria-hidden /></button>
      <button type="button" className={STEP} disabled={off(moves.fineBack)} onClick={() => go(moves.fineBack)} aria-label={`${name} a tenth of a second earlier`}>−0.1s</button>
      <button type="button" className={STEP} disabled={off(moves.fineOn)} onClick={() => go(moves.fineOn)} aria-label={`${name} a tenth of a second later`}>+0.1s</button>
      <button type="button" className={STEP} disabled={off(moves.sentence)} onClick={() => go(moves.sentence)}>{edge === 'start' ? 'Sentence start' : 'Sentence end'}</button>
    </div>
  );
}

export function ClipTrim(props: TrimProps & { suggested: Range; onReset: () => void; canReset: boolean }) {
  const { range, suggested, limits, locked, onReset, canReset } = props;
  const was = lengthOf(suggested);
  return (
    <div className="space-y-2">
      <EdgeRow edge="start" {...props} />
      <EdgeRow edge="end" {...props} />
      <div className="flex flex-wrap items-center justify-between gap-2 text-[13px] text-[#4A4E55]">
        <span aria-live="polite" data-testid="clip-length">
          <span className="font-semibold text-black">{lengthLabel(lengthOf(range))}</span>
          {lengthOf(range) !== was && <> · suggested {lengthLabel(was)}</>}
          {' '}· {limits.minSec} sec to {Math.round(limits.maxSec / 60)} min
        </span>
        <button type="button" onClick={onReset} disabled={locked || !canReset} className={`rounded px-1 font-medium underline underline-offset-4 disabled:text-[#9AA0A8] disabled:no-underline ${FOCUS}`}>Reset to suggestion</button>
      </div>
      <p className="text-[12px] text-[#6B6F76]">
        On a time: <span className={KBD}>←</span> <span className={KBD}>→</span> a word, with <span className={KBD}>Shift</span> a tenth of a second. While playing: <span className={KBD}>I</span> start here, <span className={KBD}>O</span> end here, <span className={KBD}>Space</span> play.
      </p>
    </div>
  );
}

/**
 * What is said in the clip, with a little either side. Words in the clip are
 * black, the rest grey; the word being said is marked. Click a grey word to
 * take the clip out to it, a black one to hear from there.
 */
export function ClipWords({ words, range, limits, now, locked, onRange, onSeek }: TrimProps & { now: number; onSeek: (sec: number) => void }) {
  const shown = wordsAround(words, range);
  if (shown.length === 0) return <p className="rounded-[12px] bg-[#F6F7F8] p-3 text-[14px] text-[#4A4E55]">Nobody is speaking in this part, so there are no words to show. The tenth-of-a-second steps still work.</p>;
  const active = wordAt(shown, now);
  const click = (w: Word, place: 'before' | 'in' | 'after') => {
    if (place === 'in') { onSeek(w.start); return; }
    if (locked) return;
    const next = setEdgeAt(words, range, place === 'before' ? 'start' : 'end', place === 'before' ? w.start : w.end, limits);
    if (next) onRange(next);
  };
  return (
    <p className="max-h-[132px] overflow-y-auto rounded-[12px] bg-[#F6F7F8] p-3 text-[15px] leading-relaxed" aria-label="What is said in this clip" data-testid="clip-words">
      {shown.map((w, k) => {
        const place = wordPlace(w, range);
        return (
          <span
            key={`${w.start}-${k}`} onClick={() => click(w, place)} data-place={place}
            title={place === 'in' ? 'Play from here' : place === 'before' ? 'Start the clip here' : 'End the clip here'}
            className={`cursor-pointer rounded px-[1px] ${place === 'in' ? 'text-black' : 'text-[#9AA0A8] hover:text-black'} ${k === active ? 'bg-[#C7F000]' : ''}`}
          >{w.text}{' '}</span>
        );
      })}
    </p>
  );
}
