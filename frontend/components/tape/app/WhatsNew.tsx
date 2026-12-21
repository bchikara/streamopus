'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { ArrowUpRight, Gift, X } from 'lucide-react';
import { logger } from '@/lib/logger';
import { useApiData } from '@/lib/net/useApiData';
import { useBarCache } from '@/lib/app/barCache';
import { dismissWhatsNew, isInternalLink, loadWhatsNew, markWhatsNewSeen, type WhatsNewEntry, type WhatsNewView } from '@/lib/whatsNew/whatsNewApi';
import { useFocusScope } from '@/lib/a11y/useFocusScope';
import { LoadFailed } from '../states/LoadFailed';
import { RowsSkeleton } from '../states/Skeleton';
import { FOCUS, ICON_BTN_SM, MENU } from '../ui';
import { WHATS_NEW_OPEN_EVENT, setWhatsNewSignal } from '@/lib/nav/appBarSignals';

/**
 * What's new: the Cue team's short notes about changes, in the app bar.
 *
 * Pattern: Linear's changelog entry point. A quiet lime dot on the button
 * when something new arrived since the person last looked (never a modal
 * on sign-in, never a toast); the panel is a short dated list, each entry a
 * title, a line or two of plain text and at most one link; opening the panel
 * reads them all (the dot goes), and an entry can be closed for good with
 * its X. Entries are drawn as text only (staff write plain text; no HTML).
 * Below md the button leaves the bar and the account menu's "What's new" row
 * opens this panel (Linear's mobile app keeps its changelog in the account
 * menu); the unread state reaches that row through lib/nav/appBarSignals.ts.
 */

const POLL_MS = 10 * 60_000;
const DAY = (iso: string) => new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });

function Entry({ e, onDismiss, onLink }: { e: WhatsNewEntry; onDismiss: () => void; onLink: () => void }) {
  return (
    <li data-testid="whats-new-entry" data-id={e.id} className="relative rounded-[12px] px-3 py-2.5 pr-9 hover:bg-[#F6F7F8]">
      <p className="text-[12px] text-[#6B6F76]">{DAY(e.publishedAt)}</p>
      <p className="text-[14px] font-semibold leading-snug text-black">{e.title}</p>
      <p className="mt-0.5 whitespace-pre-line text-[13px] text-[#4A4E55]">{e.body}</p>
      {e.link && (isInternalLink(e.link)
        ? <Link href={e.link} onClick={onLink} className={`mt-1 inline-flex items-center gap-1 text-[13px] font-semibold underline ${FOCUS}`}>Take a look</Link>
        : <a href={e.link} target="_blank" rel="noopener noreferrer" className={`mt-1 inline-flex items-center gap-1 text-[13px] font-semibold underline ${FOCUS}`}>Read more <ArrowUpRight size={13} aria-hidden /></a>)}
      <button type="button" data-testid="whats-new-dismiss" onClick={onDismiss} aria-label={`Close "${e.title}"`} title="Close this one"
        className={`absolute right-2 top-2 grid h-7 w-7 place-items-center rounded-full text-[#6B6F76] hover:bg-white hover:text-black ${FOCUS}`}><X size={14} aria-hidden /></button>
    </li>
  );
}

export function WhatsNew() {
  const q = useApiData<WhatsNewView>('whats-new', loadWhatsNew, { pollMs: POLL_MS });
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const { setData } = q;
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, [open]);
  const panel = useFocusScope(open, () => setOpen(false), { trap: false });
  const unread = q.data?.unread ?? 0;
  const shown = Boolean(q.data && q.data.entries.length > 0);
  useEffect(() => { setWhatsNewSignal({ shown, unread }); }, [shown, unread]);
  useEffect(() => () => setWhatsNewSignal({ shown: false, unread: 0 }), []);
  const toggle = (want?: boolean) => {
    const next = want ?? !open;
    setOpen(next);
    if (next && unread > 0) {
      setData((prev) => ({ entries: prev?.entries ?? [], seenAt: prev?.seenAt ?? null, unread: 0 }));
      markWhatsNewSeen().then((v) => { if (v) setData(v); }).catch((e: unknown) => logger.warn("Marking What's new read failed", e));
    }
  };
  const dismiss = (id: string) => {
    setData((prev) => ({ unread: prev?.unread ?? 0, seenAt: prev?.seenAt ?? null, entries: (prev?.entries ?? []).filter((x) => x.id !== id) }));
    dismissWhatsNew(id).then((v) => { if (v) setData(v); }).catch((e: unknown) => logger.warn("Closing a What's new entry failed", e));
  };
  const openRef = useRef(toggle);
  openRef.current = toggle;
  useEffect(() => {
    const show = () => openRef.current(true);
    window.addEventListener(WHATS_NEW_OPEN_EVENT, show);
    return () => window.removeEventListener(WHATS_NEW_OPEN_EVENT, show);
  }, []);
  // While loading, the gift shows only if it showed last time (lib/app/barCache.ts), so the bar does not draw it and then drop it.
  const hasNews = useBarCache<boolean>('whats-new', q.data ? q.data.entries.length > 0 : undefined);
  if (!open && (q.data ? q.data.entries.length === 0 : !hasNews)) return null;
  return (
    <div ref={ref} className="relative">
      <button type="button" data-testid="whats-new-button" onClick={() => toggle()} aria-haspopup="dialog" aria-expanded={open}
        aria-label={unread ? `What's new, ${unread} new` : "What's new"} title="What's new" className={`relative max-md:hidden ${ICON_BTN_SM}`}>
        <Gift size={16} aria-hidden />
        {unread > 0 && <span data-testid="whats-new-dot" className="absolute -right-0.5 -top-0.5 h-3 w-3 rounded-full border-[1.5px] border-black bg-[#C7F000]" aria-hidden />}
      </button>
      {open && (
        <div ref={panel} role="dialog" aria-label="What's new" data-testid="whats-new-panel" className={`fixed inset-x-4 top-[72px] z-40 sm:absolute sm:inset-x-auto sm:right-0 sm:top-full sm:mt-2 sm:w-[380px] ${MENU}`}>
          <p className="px-3 pb-1.5 pt-1 text-[15px] font-semibold">What&apos;s new in Cue</p>
          <div className="max-h-[min(440px,70vh)] overflow-y-auto border-t border-[#E3E5E8] pt-1">
            {!q.data && q.error && <LoadFailed compact error={q.error} what="what's new" onRetry={q.retry} />}
            {!q.data && !q.error && <RowsSkeleton label="Loading what's new" rows={2} frame={false} />}
            {q.data && q.data.entries.length === 0 && <p className="px-3 py-6 text-center text-[14px] text-[#4A4E55]">You are all caught up.</p>}
            {q.data && q.data.entries.length > 0 && <ul>{q.data.entries.map((e) => <Entry key={e.id} e={e} onDismiss={() => dismiss(e.id)} onLink={() => setOpen(false)} />)}</ul>}
          </div>
        </div>
      )}
    </div>
  );
}
