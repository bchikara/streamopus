'use client';

import { useEffect } from 'react';
import { BTN_SECONDARY, DIALOG } from '@/components/tape/ui';
import { useCountdownNumber } from '@/lib/studio/takeControlStore';

/**
 * The 3-2-1 before a take, on everyone's screen at the same moment (tracker
 * item rec-countdown). Riverside shows one large number over the studio for
 * host and guests alike so nobody is caught mid-sentence; Zoom's and OBS's
 * record countdowns are cancellable by whoever started them. Here: one small
 * card in the middle of the stage, nothing else covered or blocked, Cancel
 * (and Escape) for whoever runs the take. The number comes from the server's
 * end time, so someone arriving mid-countdown sees the right one.
 */
export function RecordCountdown({ onCancel }: { onCancel?: () => void }) {
  const n = useCountdownNumber();

  useEffect(() => {
    if (n === null || !onCancel) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onCancel(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [n, onCancel]);

  if (n === null) return null;
  return (
    <div className="pointer-events-none fixed inset-0 z-40 grid place-items-center px-4">
      <div role="status" aria-live="assertive" aria-label={`Recording starts in ${n}`} className={`pointer-events-auto flex w-[220px] flex-col items-center px-6 pb-5 pt-4 text-black ${DIALOG}`}>
        <p className="text-[14px] font-medium text-[#4A4E55]">Recording starts in</p>
        <span key={n} aria-hidden="true" className="mt-1 grid h-24 w-24 place-items-center rounded-full border-2 border-black bg-[#C7F000] font-tape-display text-[56px] font-medium leading-none tabular-nums motion-safe:animate-[pulse_1s_ease-out_1]">
          {n}
        </span>
        {onCancel && (
          <button type="button" onClick={onCancel} className={`${BTN_SECONDARY} mt-4`}>Cancel</button>
        )}
      </div>
    </div>
  );
}
