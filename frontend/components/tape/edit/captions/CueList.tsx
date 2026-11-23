'use client';

import { memo, useEffect, useRef } from 'react';
import type { Cue } from '@/lib/edit/captions';
import { timecode } from '@/lib/edit/timeline';
import { FOCUS } from '@/components/tape/ui';
import { WordFix, type WordFixActions } from './WordFix';
import type { TakeWord } from './takeWords';

/**
 * Every caption of the edit as it will show, in play order: click a word to
 * fix it (or Enter on a line, then pick the word), and join or hide a whole
 * caption. Lines follow the look's line breaks, so what is read here is what
 * is seen on the video (Descript's caption list, Submagic's line editor).
 */

export interface CueActions extends WordFixActions {
  seek: (edited: number) => void;
  joinNext: (cue: Cue) => void;
  hideCue: (cue: Cue) => void;
}

const ROW_BTN = `rounded-full border border-[#C9CDD2] bg-white px-2.5 py-0.5 text-[12px] hover:border-black ${FOCUS}`;

interface RowProps { cue: Cue; last: boolean; current: boolean; fixing: number | null; words: ReadonlyArray<TakeWord>; a: CueActions; open: (i: number) => void }

function CueRowInner({ cue, last, current, fixing, words, a, open }: RowProps) {
  const fixLine = fixing === null ? -1 : cue.lines.findIndex((l) => l.words.some((w) => w.index === fixing));
  return (
    <li data-testid="caption-line" data-cue={cue.id} data-current={current || undefined} className={`group rounded-[12px] px-2.5 py-2 [content-visibility:auto] [contain-intrinsic-size:auto_92px] ${current ? 'bg-white ring-[1.5px] ring-black' : 'hover:bg-white'}`}>
      <div className="flex items-start gap-2">
        <button type="button" onClick={() => a.seek(cue.start)} aria-label={`Play from ${timecode(cue.start)}`} className={`mt-0.5 shrink-0 rounded-md px-1 text-[12px] tabular-nums text-[#6B6F76] hover:text-black ${FOCUS}`}>{timecode(cue.start)}</button>
        <div className="min-w-0 flex-1 text-[14px] leading-[1.5]">
          {cue.lines.map((line, li) => (
            <p key={li}>
              {line.words.map((w, wi) => (
                <span key={w.index}>{wi > 0 ? w.gap : ''}<button type="button" data-word={w.index} aria-label={`Fix “${w.raw}”`} aria-expanded={fixing === w.index} onClick={() => open(w.index)}
                  className={`rounded-[4px] px-[1px] text-left ${fixing === w.index ? 'bg-[#C7F000]' : words[w.index]?.original ? 'underline decoration-[#9AA0A8] decoration-dotted underline-offset-4 hover:bg-[#E9EBEE]' : 'hover:bg-[#E9EBEE]'} ${FOCUS}`}>{w.raw}</button></span>
              ))}
            </p>
          ))}
        </div>
      </div>
      {fixing !== null && fixLine >= 0 && (
        <WordFix key={fixing} words={words} i={fixing} a={a} first={cue.lines[0].words[0].index === fixing} lineStart={cue.lines[fixLine].words[0].index === fixing} />
      )}
      <div className="invisible mt-1 flex gap-1.5 pl-12 group-focus-within:visible group-hover:visible">
        {!last && <button type="button" className={ROW_BTN} onClick={() => a.joinNext(cue)}>Join with next</button>}
        <button type="button" className={ROW_BTN} onClick={() => a.hideCue(cue)}>Hide caption</button>
      </div>
    </li>
  );
}

const CueRow = memo(CueRowInner);

/** `toggle(i)`: open the fix for word i, or close it when it is open (keep it stable so rows do not redraw). */
export function CueList({ cues, currentId, fixing, toggle, words, a, focusId }: { cues: Cue[]; currentId: string | null; fixing: number | null; toggle: (i: number) => void; words: ReadonlyArray<TakeWord>; a: CueActions; focusId: string | null }) {
  const list = useRef<HTMLOListElement>(null);
  useEffect(() => {
    if (!focusId) return;
    const el = list.current?.querySelector<HTMLElement>(`[data-cue="${focusId}"]`);
    el?.scrollIntoView({ block: 'center' });
    el?.querySelector<HTMLElement>('button[data-word]')?.focus();
  }, [focusId]);
  return (
    <ol ref={list} aria-label="Captions" className="space-y-1 p-2">
      {cues.map((c, k) => {
        const holds = fixing !== null && c.lines.some((l) => l.words.some((w) => w.index === fixing));
        return <CueRow key={c.id} cue={c} last={k === cues.length - 1} current={c.id === currentId} fixing={holds ? fixing : null} words={words} a={a} open={toggle} />;
      })}
    </ol>
  );
}
