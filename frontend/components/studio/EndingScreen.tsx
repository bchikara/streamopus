'use client';

import { DIALOG } from '@/components/tape/ui';

/**
 * Shown the moment the host confirms "End for everyone", until the recap has
 * opened. Pattern from Google Meet ("You ended the call for everyone" replaces
 * the call at once) and Riverside's "Ending session" step before its
 * post-recording screen: the call is gone right away, never a studio that
 * looks still live while the next page loads. Same sheet as ShowEndScreen.
 */
export function EndingScreen() {
  return (
    <div role="status" aria-live="polite" data-testid="session-ending" className="fixed inset-0 z-[110] flex items-center justify-center bg-white px-4 font-tape text-black">
      <div className={`w-full max-w-md p-8 text-center ${DIALOG}`}>
        <span className="mx-auto mb-4 block h-6 w-6 animate-spin rounded-full border-[3px] border-black border-t-[#C7F000]" aria-hidden="true" />
        <h1 className="mb-2 font-tape-display text-[28px] font-medium leading-tight tracking-tight">Ending the session</h1>
        <p className="text-[15px] text-[#4A4E55]">Everyone is leaving the room. Anything recorded keeps uploading.</p>
      </div>
    </div>
  );
}
