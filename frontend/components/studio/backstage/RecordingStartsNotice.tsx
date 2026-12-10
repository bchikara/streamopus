'use client';

import { useEffect, useRef, useState } from 'react';

/**
 * Recording never starts silently: when it begins, everyone sees it for a few
 * seconds, worded for where they are. Answers the "off the record" worry from
 * the research (docs/BACKSTAGE_RESEARCH.md).
 */

/** True for 4 s after recording starts; the guest stage uses it to keep one notice at a time at the top. */
export function useRecordingStartShown(isRecording: boolean): boolean {
  const [show, setShow] = useState(false);
  const prev = useRef(isRecording);
  useEffect(() => {
    if (!prev.current && isRecording) {
      setShow(true);
      const id = window.setTimeout(() => setShow(false), 4000);
      prev.current = isRecording;
      return () => window.clearTimeout(id);
    }
    prev.current = isRecording;
  }, [isRecording]);
  return show;
}

/**
 * `shown`: given by a parent that coordinates the top of the stage (the guest
 * studio); otherwise the notice keeps its own 4 s. On a phone it sits below the
 * panel tabs and the "What viewers see" switch, in the one slot the other top
 * notices use, never over them (studio leftovers #8).
 */
export function RecordingStartsNotice({ isRecording, place, shown }: { isRecording: boolean; place: 'stage' | 'backstage' | 'control' | null; shown?: boolean }) {
  const own = useRecordingStartShown(isRecording);
  if (!(shown ?? own)) return null;
  const text = place === 'stage' ? 'Recording starts now. You’re being recorded.'
    : place === 'backstage' ? 'Recording started on stage. You’re backstage, so you’re not recorded.'
      : place === 'control' ? 'Recording started for everyone on stage. You’re off stage, so you’re not recorded.' : 'Recording starts now.';
  // Red only for the person actually being recorded; off stage it is news, not a warning.
  const recorded = place !== 'backstage' && place !== 'control';
  return (
    <div role="status" aria-live="assertive" data-testid="recording-starts" className={`pointer-events-none absolute left-1/2 z-30 flex w-max max-w-[calc(100%-24px)] -translate-x-1/2 items-center gap-2 rounded-full border-2 border-black px-4 py-2 text-[14px] font-semibold shadow-[0_3px_0_0_#000] max-sm:text-[13px] ${recorded ? 'top-4 bg-[#FF3B1F] text-black max-sm:top-[60px]' : 'bottom-4 bg-white text-black'}`}>
      <span className={`h-2.5 w-2.5 shrink-0 rounded-full ${recorded ? 'bg-white' : 'bg-[#FF3B1F]'}`} aria-hidden="true" /> {text}
    </div>
  );
}
