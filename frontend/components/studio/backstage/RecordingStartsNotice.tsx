'use client';

import { useEffect, useRef, useState } from 'react';

/**
 * Recording never starts silently: when it begins, everyone sees it for a few
 * seconds, worded for where they are. Answers the "off the record" worry from
 * the research (docs/BACKSTAGE_RESEARCH.md).
 */
export function RecordingStartsNotice({ isRecording, place }: { isRecording: boolean; place: 'stage' | 'backstage' | 'control' | null }) {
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
  if (!show) return null;
  const text = place === 'stage' ? 'Recording starts now. You’re being recorded.'
    : place === 'backstage' ? 'Recording started on stage. You’re backstage, so you’re not recorded.'
      : place === 'control' ? 'Recording started for everyone on stage. You’re off stage, so you’re not recorded.' : 'Recording starts now.';
  return (
    <div role="status" aria-live="assertive" className="pointer-events-none absolute left-1/2 top-4 z-30 flex w-max max-w-[calc(100%-24px)] -translate-x-1/2 items-center gap-2 rounded-full border-2 border-black bg-[#FF3B1F] px-4 py-2 text-[14px] font-semibold text-white shadow-[0_3px_0_0_#000]">
      <span className="h-2.5 w-2.5 rounded-full bg-white" aria-hidden="true" /> {text}
    </div>
  );
}
