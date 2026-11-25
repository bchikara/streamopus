'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import type { WordChange } from '@/lib/edit/captionFixes';
import { speakerViews, type SpeakerEntry } from '@/lib/edit/speakers';
import { correctWords, saveSpeakers } from '../edit/captions/takeWords';
import { FixBars, useTextFixes } from '../edit/transcript/TextFixes';
import type { NoticeAction, SpeakerTools } from '../edit/transcript/fixHistory';
import { useFillerLookup, useShowFillers } from '../edit/transcript/useFillers';
import { BTN_SECONDARY, FOCUS } from '../ui';
import { clock, type Line, type Word } from './transcriptText';

/**
 * The Library's transcript text, with the same fixes as the editor's
 * transcript (TextFixes.tsx): click a word or a time to jump there, double
 * click a word to correct its spelling (one word, or all that say the same),
 * click a speaker's name to rename them or say two speakers are the same
 * person, and "Show fillers" dims Clean up's filler words. Pattern: Otter's
 * and Riverside's take transcripts, where speaker names and spellings are
 * fixed in the text itself and every export follows. There is no edit here,
 * so nothing can be cut: removing fillers happens in the editor.
 */

interface Props {
  takeId: string;
  /** Words with speakers as named (lib/edit/speakers.ts showSpeakers). */
  words: ReadonlyArray<Word>;
  lines: ReadonlyArray<Line>;
  speakers: ReadonlyArray<SpeakerEntry>;
  fillers?: ReadonlyArray<readonly [number, number]>;
  current: number;
  onSeek: (sec: number) => void;
  /** The word fixes as saved, to show at once. */
  onWords: (changes: ReadonlyArray<WordChange>) => void;
  onSpeakers: (list: SpeakerEntry[]) => void;
}

interface Notice { text: string; action?: NoticeAction }

function useNotice(): [Notice | null, (text: string, action?: NoticeAction) => void] {
  const [notice, setNotice] = useState<Notice | null>(null);
  useEffect(() => { if (!notice) return; const t = window.setTimeout(() => setNotice(null), notice.action ? 8000 : 3200); return () => window.clearTimeout(t); }, [notice]);
  return [notice, useCallback((text: string, action?: NoticeAction) => setNotice({ text, action }), [])];
}

/** Word fixes and speaker changes saved on the take, each shown here at once and able to be taken back. */
function useSavers(p: Props) {
  const { takeId, words, speakers, onWords, onSpeakers } = p;
  const onCorrect = useCallback(async (changes: WordChange[]) => {
    const problem = await correctWords(takeId, changes);
    if (!problem) onWords(changes);
    return problem;
  }, [takeId, onWords]);
  const tools = useMemo<SpeakerTools>(() => {
    const put = async (body: Parameters<typeof saveSpeakers>[1]) => { const r = await saveSpeakers(takeId, body); if (typeof r !== 'string') onSpeakers(r); return r; };
    return {
      at: () => speakerViews(words, speakers),
      save: async (_i, change) => {
        const before = [...speakers];
        const after = await put(change);
        if (typeof after === 'string') return after;
        const back = async (list: SpeakerEntry[]) => { const r = await put({ speakers: list }); return typeof r === 'string' ? r : null; };
        return { undo: () => back(before), redo: () => back(after) };
      },
    };
  }, [takeId, words, speakers, onSpeakers]);
  return { onCorrect, tools };
}

export function TakeTranscriptText(p: Props) {
  const { words, lines, current, onSeek } = p;
  const [notice, say] = useNotice();
  const { onCorrect, tools } = useSavers(p);
  const named = words.some((w) => w.speakerId);
  const fixes = useTextFixes({ words, onCorrect, speakers: named ? tools : undefined, say });
  const [showFillers, setShowFillers] = useShowFillers();
  const fillers = useFillerLookup(words.length, p.fillers, showFillers);

  return (
    <>
      {p.fillers && p.fillers.length > 0 && (
        <label className="mt-3 flex w-fit cursor-pointer items-center gap-2 text-[13px] text-[#4A4E55]">
          <input type="checkbox" data-testid="show-fillers" checked={showFillers} onChange={(e) => setShowFillers(e.target.checked)} className="size-4 accent-black" />
          Show fillers ({p.fillers.length}). Remove them in the editor.
        </label>
      )}
      <div className="mt-3 overflow-hidden rounded-[16px] empty:hidden"><FixBars fixes={fixes} words={words} speakers={named ? tools : undefined} /></div>
      {notice && (
        <p role="status" data-testid="transcript-status" className="mt-2 flex items-center gap-2 text-[13px] text-[#4A4E55]">
          <span className="min-w-0 flex-1">{notice.text}</span>
          {notice.action && <button type="button" data-testid="transcript-undo" onClick={() => { notice.action?.run(); say('Working…'); }} className={`${BTN_SECONDARY} !px-3 !py-1 !text-[13px]`}>{notice.action.label}</button>}
        </p>
      )}
      <ol className="mt-3 max-h-[62vh] space-y-1 overflow-y-auto pr-1" data-testid="take-transcript">
        {lines.map((l, i) => {
          const on = i === current;
          const newSpeaker = Boolean(l.speaker) && l.speaker !== lines[i - 1]?.speaker;
          return (
            <li key={`${l.start}-${l.from}`}>
              {newSpeaker && (named
                ? <button type="button" data-testid="transcript-speaker" title="Rename this speaker" onClick={() => fixes.editSpeaker(l.from)} className={`mt-3 rounded-[8px] px-3 py-0.5 text-[13px] font-semibold text-black hover:bg-[#F6F7F8] hover:underline ${FOCUS}`}>{l.speaker}</button>
                : <p className="mt-3 px-3 text-[13px] font-semibold text-black">{l.speaker}</p>)}
              <div className={`grid grid-cols-[52px_minmax(0,1fr)] gap-3 rounded-[12px] px-3 py-2 text-[15px] leading-relaxed ${on ? 'bg-[#F6F7F8]' : 'hover:bg-[#F6F7F8]'}`} aria-current={on ? 'true' : undefined}>
                <button type="button" onClick={() => onSeek(l.start)} className={`self-start rounded pt-0.5 text-left text-[13px] tabular-nums ${on ? 'font-semibold text-black' : 'text-[#6B6F76]'} ${FOCUS}`} aria-label={`Play from ${clock(l.start)}`}>{clock(l.start)}</button>
                <span>
                  {words.slice(l.from, l.to + 1).map((w, k) => {
                    const wi = l.from + k;
                    const filler = fillers ? fillers.starts[wi] >= 0 : false;
                    return (
                      <span key={wi} data-w={wi} data-filler={filler || undefined} title="Double click to correct the spelling" onClick={() => onSeek(w.start)} onDoubleClick={() => fixes.correct(wi)}
                        className={`cursor-pointer rounded-[3px] hover:bg-[#E9EBEE] ${fixes.correcting === wi ? 'bg-[#C7F000]' : ''} ${filler ? 'text-[#6B6F76] underline decoration-wavy decoration-[#B9BEC5] underline-offset-[5px]' : ''}`}>
                        {w.text.trim()}{' '}
                      </span>
                    );
                  })}
                </span>
              </div>
            </li>
          );
        })}
      </ol>
    </>
  );
}
