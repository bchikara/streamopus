'use client';

import { Pause, Play } from 'lucide-react';
import { FOCUS } from '@/components/tape/ui';

/**
 * Pause / Resume beside Stop while a take runs (tracker item rec-pause-resume).
 * Riverside, Zoom and Descript Rooms put Pause right next to Stop and swap it
 * for Resume while paused; the take stays one recording. Shown only to whoever
 * can start and stop the take (host, producer).
 */
export function RecordPauseButton({ paused, disabled, onPause, onResume }: { paused: boolean; disabled?: boolean; onPause: () => void; onResume: () => void }) {
  return (
    <button
      type="button"
      onClick={paused ? onResume : onPause}
      disabled={disabled}
      aria-pressed={paused}
      title={paused ? 'Resume recording' : 'Pause recording'}
      aria-label={paused ? 'Resume recording' : 'Pause recording'}
      className={`inline-flex h-11 items-center gap-1.5 rounded-full border-[1.5px] border-black px-3 text-[14px] font-semibold disabled:opacity-50 max-sm:w-11 max-sm:justify-center max-sm:px-0 ${paused ? 'bg-[#C7F000] text-black' : 'bg-white text-black hover:bg-[#F6F7F8]'} ${FOCUS}`}
    >
      {paused ? <Play size={16} aria-hidden="true" /> : <Pause size={16} aria-hidden="true" />}
      <span className="hidden sm:inline">{paused ? 'Resume' : 'Pause'}</span>
    </button>
  );
}
