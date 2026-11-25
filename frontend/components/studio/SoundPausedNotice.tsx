'use client';

import { useEffect, useRef, useState } from 'react';
import { VolumeX, X } from 'lucide-react';
import { useResilientStudio } from '@/contexts/ResilientStudioContext';
import { useAudioClock } from '@/hooks/useAudioClock';
import { recordingOrchestrator, type PerStreamProgress } from '@/lib/recording/RecordingOrchestrator';
import { LOSSLESS_LOST_MESSAGE, SOUND_PAUSED_MESSAGE, soundNotice } from '@/lib/media/audioClock';
import { BTN_SECONDARY, FOCUS } from '@/components/tape/ui';

/**
 * The computer's sound is paused (lid closed with the built-in speakers as
 * the output, lib/media/audioClock), so mic meters and the lossless WAV
 * recorder get nothing. Same placement and shape as DeviceNotice (Google
 * Meet's device notice): one line, the fix, a "Check again". Calm while
 * nothing is lost; red only while a lossless take is missing its WAV.
 */

const losslessRunning = (entries: PerStreamProgress[]): boolean =>
  entries.some((e) => e.streamType === 'wav' && (e.status === 'recording' || (e.status === 'failed' && Boolean(e.error))));

function useLosslessTake(onStart: () => void): boolean {
  const [on, setOn] = useState(() => losslessRunning(recordingOrchestrator.getActiveStreams()));
  const started = useRef(onStart);
  started.current = onStart;
  useEffect(() => {
    let was = losslessRunning(recordingOrchestrator.getActiveStreams());
    return recordingOrchestrator.onProgress((entries) => {
      const now = losslessRunning(entries);
      // A lossless take just started: check the sound clock again so a stall is said at once.
      if (now && !was) started.current();
      was = now;
      setOn(now);
    });
  }, []);
  return on;
}

export function SoundPausedNotice() {
  const { deviceNotice } = useResilientStudio();
  const clock = useAudioClock(true);
  const lossless = useLosslessTake(clock.recheck);
  const notice = soundNotice(clock.state, lossless);
  const [dismissed, setDismissed] = useState<string | null>(null);
  useEffect(() => { if (notice === 'none') setDismissed(null); }, [notice]);
  if (notice === 'none' || dismissed === notice) return null;
  const loud = notice === 'lossless';
  return (
    <div
      role={loud ? 'alert' : 'status'}
      className={`fixed left-1/2 z-50 flex w-[min(620px,calc(100vw-32px))] -translate-x-1/2 items-center gap-3 rounded-[16px] border-2 border-black bg-white px-4 py-3 text-[14px] text-black shadow-[0_4px_0_0_#000] max-sm:flex-wrap ${deviceNotice ? 'top-[12rem]' : 'top-[7.5rem]'}`}
    >
      <VolumeX className={`h-4 w-4 shrink-0 ${loud ? 'text-[#C42A14]' : 'text-[#4A4E55]'}`} aria-hidden="true" />
      <p className="min-w-0 flex-1">{loud ? LOSSLESS_LOST_MESSAGE : SOUND_PAUSED_MESSAGE}</p>
      <button type="button" onClick={clock.recheck} disabled={clock.checking} className={`${BTN_SECONDARY} shrink-0 !px-3.5 !py-1 !text-[13px]`}>
        {clock.checking ? 'Checking…' : 'Check again'}
      </button>
      <button type="button" onClick={() => setDismissed(notice)} aria-label="Dismiss" className={`shrink-0 rounded-full p-1 text-[#4A4E55] hover:bg-[#F6F7F8] hover:text-black ${FOCUS}`}>
        <X className="h-4 w-4" />
      </button>
    </div>
  );
}
