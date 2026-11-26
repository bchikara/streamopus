'use client';

import { Play } from 'lucide-react';
import { SOURCE_STRIDE, spoken } from '@/lib/edit/doc';
import { dullLabel, reasonLabel, retakeState, type DullStretch, type RetakeGroup } from '@/lib/edit/retakes';
import type { TextWord, WordMap } from '@/lib/edit/text';
import { timecode } from '@/lib/edit/timeline';
import { BTN_PRIMARY_SM, CHIP, FOCUS } from '@/components/tape/ui';

/**
 * One retake and one stretch to tighten, as review cards (Grammarly's
 * suggestion card, Descript's Remove retakes review): what was found and why,
 * every attempt readable and playable, the earlier ones shown struck through
 * as a preview of what accepting removes, and the decision one click away.
 */

export const SMALL = `rounded-full border-[1.5px] border-black bg-white px-2.5 py-1 text-[12px] font-medium hover:bg-[#F6F7F8] disabled:opacity-40 ${FOCUS}`;
const LINK = `rounded-[6px] px-1 text-[12px] font-medium text-black underline underline-offset-2 hover:bg-[#E9EBEE] ${FOCUS}`;
const MAX_CHARS = 220;

function PlayButton({ at, onPlay, label }: { at: number; onPlay: (sec: number) => void; label: string }) {
  const slot = at - (at % SOURCE_STRIDE);
  return (
    <button type="button" aria-label={label} title="Play from a second before" onClick={() => onPlay(Math.max(slot, at - 1))}
      className={`mt-0.5 grid h-6 w-6 shrink-0 place-items-center rounded-full border-[1.5px] border-black bg-white hover:bg-[#F6F7F8] ${FOCUS}`}><Play size={10} aria-hidden /></button>
  );
}

const clip = (s: string) => (s.length > MAX_CHARS ? `${s.slice(0, MAX_CHARS - 1)}…` : s);
const textOf = (words: ReadonlyArray<TextWord>, from: number, to: number) => clip(words.slice(from, to + 1).map((w) => w.text.trim()).join(' '));

interface RetakeCardProps {
  g: RetakeGroup; keeper: number; words: ReadonlyArray<TextWord>; map: WordMap;
  name: string | null; source: string | null;
  onPlay: (sec: number) => void; onAccept: () => void; onRestore: () => void; onKeepBoth: () => void; onUse: (k: number) => void;
}

export function RetakeCard({ g, keeper, words, map, name, source, onPlay, onAccept, onRestore, onKeepBoth, onUse }: RetakeCardProps) {
  const state = retakeState(map, g, keeper);
  return (
    <li data-testid="retake-item" data-state={state} className="space-y-2 px-3 py-3" style={{ contentVisibility: 'auto', containIntrinsicSize: 'auto 140px' }}>
      <p className="flex flex-wrap items-center gap-1.5 text-[12px] text-[#6B6F76]">
        <span className="tabular-nums">{timecode(g.attempts[0].start % SOURCE_STRIDE)}</span>
        {name && <span className="font-semibold text-black">{name}</span>}
        {source && <span className="rounded-full bg-[#F6F7F8] px-1.5 py-px text-[11px] font-medium text-[#4A4E55]">{source}</span>}
        <span className={CHIP}>{reasonLabel(g)}</span>
        {g.confidence === 'medium' && <span className="text-[11px]">worth a listen</span>}
      </p>
      <ol className="space-y-1.5">
        {g.attempts.map((a, k) => {
          const kept = k === keeper;
          return (
            <li key={a.from} data-testid="retake-attempt" data-kept={kept || undefined} className={`flex items-start gap-2 rounded-[10px] border-l-[3px] py-1 pl-2 pr-1 ${kept ? 'border-[#C7F000] bg-[#F7FBE5]' : 'border-transparent bg-[#F6F7F8]'}`}>
              <PlayButton at={a.start} onPlay={onPlay} label={`Play attempt ${k + 1}`} />
              <div className="min-w-0 flex-1">
                <p className={`text-[13px] leading-snug ${kept ? 'text-black' : 'text-[#6B6F76] line-through decoration-dashed decoration-[1.5px]'}`}>{textOf(words, a.from, a.to)}</p>
                <p className="mt-0.5 flex items-center gap-1 text-[11px] text-[#6B6F76]">
                  {kept ? <span className="font-semibold text-black">Keeping this one</span> : state === 'pending' && <button type="button" className={LINK} data-testid="retake-use" onClick={() => onUse(k)}>Use this one instead</button>}
                  {!a.complete && <span>breaks off</span>}
                </p>
              </div>
            </li>
          );
        })}
      </ol>
      <div className="flex flex-wrap items-center gap-2">
        {state === 'applied' && <><span className="text-[12px] text-[#4A4E55]">Removed.</span><button type="button" className={SMALL} onClick={onRestore}>Restore</button></>}
        {state === 'blocked' && <span className="text-[12px] text-[#4A4E55]">The attempt to keep is cut. Restore it, or use another one.</span>}
        {state === 'pending' && <button type="button" data-testid="retake-accept" className={`${BTN_PRIMARY_SM} !px-3 !py-1 !text-[12px]`} onClick={onAccept}>Accept</button>}
        {state !== 'applied' && <button type="button" data-testid="retake-keep-both" className={SMALL} onClick={onKeepBoth}>Keep both</button>}
      </div>
    </li>
  );
}

interface DullCardProps {
  d: DullStretch; applied: boolean; saves: number; source: string | null;
  onPlay: (sec: number) => void; onTighten: () => void; onRestore: () => void; onShow: () => void; onDismiss: () => void;
}

export function DullCard({ d, applied, saves, source, onPlay, onTighten, onRestore, onShow, onDismiss }: DullCardProps) {
  const action = d.kind === 'crosstalk' ? 'Shorten' : 'Tighten pauses';
  return (
    <li data-testid="dull-item" data-kind={d.kind} data-state={applied ? 'applied' : 'pending'} className="space-y-2 px-3 py-3" style={{ contentVisibility: 'auto', containIntrinsicSize: 'auto 96px' }}>
      <div className="flex items-start gap-2">
        <PlayButton at={d.start} onPlay={onPlay} label={`Play from ${timecode(d.start % SOURCE_STRIDE)}`} />
        <div className="min-w-0 flex-1 text-[13px] leading-snug">
          <p className="flex flex-wrap items-center gap-1.5 text-[12px] text-[#6B6F76]">
            <span className="tabular-nums">{timecode(d.start % SOURCE_STRIDE)}–{timecode(d.end % SOURCE_STRIDE)}</span>
            {source && <span className="rounded-full bg-[#F6F7F8] px-1.5 py-px text-[11px] font-medium text-[#4A4E55]">{source}</span>}
          </p>
          <p className={applied ? 'text-[#6B6F76]' : 'text-black'}>{dullLabel(d)}</p>
          <p className="text-[12px] text-[#4A4E55]">
            {applied ? 'Tightened.' : d.kind === 'crosstalk' ? `Keeps the first and last seconds, saves ${spoken(saves)}.` : `Shortens each pause to a beat, saves ${spoken(saves)}. No words are cut.`}
          </p>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-2 pl-8">
        {applied ? <button type="button" className={SMALL} onClick={onRestore}>Restore</button>
          : <button type="button" data-testid="dull-tighten" disabled={saves <= 0} className={`${BTN_PRIMARY_SM} !px-3 !py-1 !text-[12px]`} onClick={onTighten}>{action}</button>}
        <button type="button" className={SMALL} onClick={onShow}>Show in text</button>
        {!applied && <button type="button" data-testid="dull-dismiss" className={SMALL} onClick={onDismiss}>Leave it</button>}
      </div>
    </li>
  );
}
