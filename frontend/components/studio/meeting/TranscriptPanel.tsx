'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowDown, X } from 'lucide-react';
import { Sheet } from '@/components/cue/Sheet';
import { clock, groupTurns, type MeetingLine } from '@/lib/meeting/files';
import type { CaptureTrouble } from '@/lib/meeting/recorder';
import { FOCUS } from '@/components/tape/ui';

/**
 * The live transcript beside the call. Otter and Google Meet pattern: one
 * turn per speaker in a row with their name and time, new words arrive at the
 * bottom and the list follows them unless you scrolled up to read, then a
 * "Jump to latest" pill brings you back (never yanks you away mid-read).
 * Who is not transcribed is listed at the top, so it is never a surprise.
 */

export interface TranscriptPerson { userId: string; name: string; optedOut: boolean }

interface Props {
  isOpen: boolean;
  onClose: () => void;
  lines: MeetingLine[];
  paused: boolean;
  people: TranscriptPerson[];
  trouble: CaptureTrouble;
  failed: boolean;
}

function Status({ paused, trouble, failed, empty }: { paused: boolean; trouble: CaptureTrouble; failed: boolean; empty: boolean }) {
  const line = failed ? 'The transcript could not be loaded. It keeps trying.'
    : trouble ? 'Live transcript is unavailable right now. Cue keeps trying; nothing is saved meanwhile.'
      : paused ? 'Paused by the host. Nothing is transcribed until it resumes.'
        : empty ? 'Lines appear here as people talk.' : null;
  return line ? <p role="status" className="mx-4 mt-3 rounded-[12px] bg-[#F6F7F8] px-3 py-2 text-[13px] text-[#4A4E55]">{line}</p> : null;
}

function useFollow(count: number) {
  const box = useRef<HTMLDivElement>(null);
  const [following, setFollowing] = useState(true);
  useEffect(() => {
    if (following && box.current) box.current.scrollTop = box.current.scrollHeight;
  }, [count, following]);
  const onScroll = () => {
    const el = box.current;
    if (el) setFollowing(el.scrollHeight - el.scrollTop - el.clientHeight < 40);
  };
  return { box, following, onScroll, jump: () => setFollowing(true) };
}

export function TranscriptPanel({ isOpen, onClose, lines, paused, people, trouble, failed }: Props) {
  const turns = useMemo(() => groupTurns(lines), [lines]);
  const follow = useFollow(lines.length);
  const out = people.filter((p) => p.optedOut);
  return (
    <Sheet
      open={isOpen} onClose={onClose} side="right" width="w-full sm:w-[380px] sm:max-w-[380px]" docked
      header={
        <div className="flex flex-shrink-0 items-center justify-between border-b-[1.5px] border-black px-4 py-3.5">
          <h2 id="cue-sheet-title" className="font-tape-display text-[18px] font-medium text-black">Transcript</h2>
          <button type="button" onClick={onClose} aria-label="Close transcript" className={`grid h-8 w-8 place-items-center rounded-full text-black hover:bg-[#F6F7F8] max-sm:h-11 max-sm:w-11 ${FOCUS}`}>
            <X className="h-4 w-4" />
          </button>
        </div>
      }
      bodyClassName="relative flex min-h-0 flex-1 flex-col"
    >
      {out.length > 0 && (
        <p className="mx-4 mt-3 text-[13px] text-[#4A4E55]">
          <span className="font-medium text-black">Not transcribed:</span> {out.map((p) => p.name).join(', ')}
        </p>
      )}
      <Status paused={paused} trouble={trouble} failed={failed} empty={lines.length === 0} />
      <div ref={follow.box} onScroll={follow.onScroll} aria-live="polite" aria-label="Transcript lines" data-testid="meeting-transcript" className="min-h-0 flex-1 overflow-y-auto px-4 py-3">
        <ol className="space-y-4">
          {turns.map((t) => (
            <li key={t.lines[0].id}>
              <p className="flex items-baseline gap-2 text-[13px]"><span className="font-semibold text-black">{t.name}</span><span className="tabular-nums text-[#6B6F76]">{clock(t.startMs)}</span></p>
              <p className="mt-0.5 text-[15px] leading-relaxed text-black">{t.lines.map((l) => l.text).join(' ')}</p>
            </li>
          ))}
        </ol>
      </div>
      {!follow.following && (
        <button type="button" onClick={follow.jump} className={`absolute bottom-3 left-1/2 inline-flex -translate-x-1/2 items-center gap-1.5 rounded-full border-[1.5px] border-black bg-white px-3 py-1.5 text-[13px] font-medium shadow-[0_3px_0_0_#000] ${FOCUS}`}>
          <ArrowDown size={14} aria-hidden /> Jump to latest
        </button>
      )}
    </Sheet>
  );
}
