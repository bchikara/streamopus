'use client';

import { BTN_PRIMARY_SM } from '@/components/tape/ui';
import { tapeFontVars } from '@/components/tape/fonts';
import { removalMessage, type StudioRemoval } from '@/lib/studio/identityGuard';

interface Props {
  why: StudioRemoval;
  /** The account the browser holds now, when it differs from the one this tab joined as. */
  nowName: string | null;
}

/**
 * This tab left the studio for good: another account signed in elsewhere in
 * this browser, or the studio opened in another window. One calm full-width
 * line and one action, no reconnect loop (WhatsApp Web's "open in another
 * window, Use here" and Meet's "joined from another device": say what happened,
 * offer the one way back, never retry by itself).
 */
export function StudioRemovedLine({ why, nowName }: Props) {
  // A full meeting (Zoom/Meet "this meeting is full"): the same calm line, never an error page.
  const label = why === 'replaced' ? 'Use the studio here' : why === 'meeting-full' ? 'Try again' : 'Reload';
  return (
    <div className={`${tapeFontVars} min-h-dvh bg-white font-tape text-black`}>
      <div role="status" data-testid={`studio-removed-${why}`} className="flex w-full flex-wrap items-center gap-3 border-b-[1.5px] border-black bg-[#F6F7F8] px-4 py-3 sm:px-6">
        <p className="min-w-0 flex-1 text-[15px]">{removalMessage(why, nowName)}</p>
        <button type="button" onClick={() => window.location.reload()} className={BTN_PRIMARY_SM}>{label}</button>
      </div>
    </div>
  );
}
