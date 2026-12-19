'use client';

import { useEffect, useState } from 'react';
import { usePathname } from 'next/navigation';
import { Check, CloudOff } from 'lucide-react';
import { isReachable, onReachability, retryNow, startReachabilityWatch } from '@/lib/net/reachability';
import { useModalOpen } from '@/lib/a11y/useModalOpen';
import { FOCUS } from '../ui';

/**
 * "Can't reach Cue. Retrying…": one small pill for the whole app when the
 * API stops answering (Figma's "Reconnecting", Linear's and Notion's offline
 * indicator). It never blocks, it retries by itself with backoff, offers
 * Retry now, says "Back online" for a moment when it recovers, and every
 * list on the page refreshes then (lib/net/useApiData). Panels stay quiet
 * meanwhile, so there is never a red box per panel at the same time.
 *
 * While a dialog or sheet is open it moves to the top edge, so it never sits
 * over the dialog's buttons at the bottom of a phone screen.
 *
 * Waits a second before showing, so a single dropped request never flashes
 * it. Not shown where the page owns the message: the studio and green room
 * (their own connection states), guest join links, and render-only pages.
 */

const OWN_MESSAGE = /^\/(studio|join|egress|export-layer|overlay)(\/|$)/;
const SHOW_AFTER_MS = 1000;
const BACK_FOR_MS = 2500;

type View = 'hidden' | 'down' | 'back';

export function ConnectionBanner() {
  const path = usePathname() ?? '';
  const [view, setView] = useState<View>('hidden');

  useEffect(() => startReachabilityWatch(), []);

  useEffect(() => {
    let showTimer = 0;
    let hideTimer = 0;
    const off = onReachability((up) => {
      window.clearTimeout(showTimer);
      window.clearTimeout(hideTimer);
      if (!up) { showTimer = window.setTimeout(() => { if (!isReachable()) setView('down'); }, SHOW_AFTER_MS); return; }
      setView((v) => (v === 'down' ? 'back' : 'hidden'));
      hideTimer = window.setTimeout(() => setView('hidden'), BACK_FOR_MS);
    });
    return () => { off(); window.clearTimeout(showTimer); window.clearTimeout(hideTimer); };
  }, []);

  const modal = useModalOpen(view !== 'hidden');
  if (view === 'hidden' || OWN_MESSAGE.test(path)) return null;
  return (
    <div className={`pointer-events-none fixed inset-x-0 z-[90] flex justify-center px-4 ${modal ? 'top-[calc(env(safe-area-inset-top)+12px)]' : 'bottom-[calc(1.25rem+var(--app-tabs,0px)+var(--upload-tray,0px))]'}`}>
      <div role="status" aria-live="polite" data-testid="connection-banner" data-state={view} className="pointer-events-auto flex max-w-full items-center gap-3 rounded-full border-2 border-black bg-white py-2 pl-4 pr-2 text-[14px] text-black shadow-[0_4px_0_0_#000] motion-safe:animate-[cue-appear_200ms_ease-out_both]">
        {view === 'down' ? (
          <>
            <CloudOff size={16} aria-hidden className="shrink-0 text-[#4A4E55]" />
            <span className="min-w-0 truncate">Can’t reach Cue. Retrying…</span>
            <button type="button" onClick={retryNow} className={`shrink-0 rounded-full border-[1.5px] border-black px-3 py-1 text-[13px] font-medium hover:bg-[#F6F7F8] ${FOCUS}`}>Retry now</button>
          </>
        ) : (
          <>
            <span className="grid h-5 w-5 shrink-0 place-items-center rounded-full bg-[#C7F000]" aria-hidden><Check size={12} strokeWidth={3} /></span>
            <span className="pr-2">Back online</span>
          </>
        )}
      </div>
    </div>
  );
}
