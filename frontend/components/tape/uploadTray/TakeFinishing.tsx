'use client';

import { useEffect, useState } from 'react';
import { usePathname } from 'next/navigation';
import { Check, Loader2 } from 'lucide-react';
import { useUserProfile } from '@/contexts/UserProfileContext';
import { resolveUserId } from '@/lib/auth/user';
import { refreshLocal, resumeAll, useResumeState } from '@/lib/recording/backgroundResume';
import { refreshShows } from '../home/data';
import { tapeFontVars } from '../fonts';

/**
 * Finishes take uploads this device still holds, on every route of every tab
 * (mounted at the root, components/RootProvider.tsx), with one calm line
 * (Google Drive / Dropbox background upload status: small, in a corner, never
 * blocking, a short "done" when it resolves). Leaving the page while it runs
 * asks first, the same as the studio's "Keep this tab open".
 *
 * One tab uploads a take (Web Locks, lib/recording/takeLock.ts); the others
 * ask again every RETRY_MS, so closing the uploading tab hands the take to
 * another open one, which carries on from the parts the server holds. The
 * studio owns its own takes (it recovers them on join), so this stays out of
 * /studio. The work itself: lib/recording/backgroundResume.ts.
 */
const RETRY_MS = 15_000;

export function TakeFinishing() {
  const { user } = useUserProfile();
  const me = resolveUserId(user);
  const { running, finished } = useResumeState();
  const [doneShown, setDoneShown] = useState(false);
  const inStudio = (usePathname() ?? '').startsWith('/studio');

  useEffect(() => {
    if (!me || inStudio) return;
    const settled = () => { refreshShows(); void refreshLocal(me); };
    void resumeAll(me, settled);
    // Takes running here are skipped; a take another tab holds is tried again, so it moves here if that tab closes.
    const id = window.setInterval(() => void resumeAll(me, settled), RETRY_MS);
    return () => window.clearInterval(id);
  }, [me, inStudio]);

  useEffect(() => {
    if (!running.size) return;
    const warn = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = ''; };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [running.size]);

  useEffect(() => {
    if (!finished || running.size) return;
    setDoneShown(true);
    const id = window.setTimeout(() => setDoneShown(false), 6000);
    return () => window.clearTimeout(id);
  }, [finished, running.size]);

  if (!running.size && !doneShown) return null;
  const n = running.size;
  return (
    <div role="status" aria-live="polite" data-testid="take-finishing"
      className={`${tapeFontVars} fixed bottom-[calc(1rem+var(--app-tabs,0px))] left-4 z-[94] flex max-w-[calc(100vw-32px)] items-center gap-2 rounded-full border-[1.5px] border-black bg-white px-4 py-2 font-tape text-[14px] text-black shadow-[0_3px_0_0_#000]`}>
      {n ? (
        <><Loader2 size={15} className="animate-spin" aria-hidden /> <span className="font-medium">Finishing {n === 1 ? '1 upload' : `${n} uploads`}…</span><span className="text-[#4A4E55]">Keep this tab open</span></>
      ) : (
        <><span className="grid h-[18px] w-[18px] place-items-center rounded-full bg-[#C7F000]"><Check size={11} strokeWidth={3} aria-hidden /></span> <span className="font-medium">Upload finished</span></>
      )}
    </div>
  );
}
