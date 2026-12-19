'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { X } from 'lucide-react';
import { bannerOf } from '@/lib/billing/accessView';
import { FOCUS } from '../ui';
import { tapeFontVars } from '../fonts';
import { useAccess } from './useAccess';

/**
 * One calm line about the trial or the read-only state, with one link,
 * "Choose a plan". Today shows the days left (`includeTrial`); the dashboard
 * shell shows only the read-only line, on every screen but Today.
 *
 * Pattern (Loom's trial bar, Descript's lapsed-plan bar): a thin strip above
 * the page, never red (red is for real failures), never blocking, and it can
 * be closed for this visit. Closed per browser session, so it comes back next
 * time without nagging during this one.
 */

const KEY = 'cue.accessBanner.closed';

function closedKind(): string | null {
  try { return window.sessionStorage.getItem(KEY); } catch { return null; }
}

/** `shell`: drawn by the dashboard layout above a page, in the page's width. */
export function AccessBanner({ includeTrial = false, shell = false }: { includeTrial?: boolean; shell?: boolean }) {
  const access = useAccess();
  const [closed, setClosed] = useState<string | null>(null);
  useEffect(() => { setClosed(closedKind()); }, []);
  const view = bannerOf(access, new Date(), includeTrial);
  if (!view || closed === view.kind) return null;
  const close = () => {
    setClosed(view.kind);
    try { window.sessionStorage.setItem(KEY, view.kind); } catch { /* private window: closed for this page only */ }
  };
  const line = (
    <div role="status" data-testid={`access-banner-${view.kind}`}
      className={`flex items-start gap-3 rounded-[14px] px-4 py-2.5 text-[14px] text-black ${view.kind === 'trial' ? 'bg-[#F6F7F8]' : 'bg-[#F4FBD0]'}`}>
      <p className="min-w-0 flex-1 leading-snug">
        {view.text}{' '}
        <Link href={view.href} className={`whitespace-nowrap font-semibold underline underline-offset-2 ${FOCUS}`}>{view.cta}</Link>
      </p>
      <button type="button" onClick={close} aria-label="Close for now" className={`-mr-1 grid h-7 w-7 shrink-0 place-items-center rounded-full text-[#4A4E55] hover:bg-white hover:text-black ${FOCUS}`}>
        <X size={14} />
      </button>
    </div>
  );
  return shell ? <div className={`${tapeFontVars} mx-auto max-w-[1240px] px-5 pt-3 font-tape sm:px-8`}>{line}</div> : line;
}
