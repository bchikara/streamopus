'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { BookOpen, Gift, Inbox, LifeBuoy, ListChecks, LogOut, Settings, Shield, Sparkles } from 'lucide-react';
import { openSupportChat } from '@/components/support';
import { isSupportStaff } from '@/lib/support/inboxApi';
import { useAuth } from '@/contexts/auth';
import { Avatar } from '@/components/cue/Avatar';
import { useUserProfile } from '@/contexts/UserProfileContext';
import { useBarCache } from '@/lib/app/barCache';
import { useFocusScope } from '@/lib/a11y/useFocusScope';
import { rovingKeyDown } from '@/lib/a11y/roving';
import { openAskCue } from '@/lib/agent/view';
import { useOnboarding } from '@/lib/onboarding/useOnboarding';
import { checklistFor, progressOf, showChecklist } from '@/lib/onboarding/checklist';
import { openChecklist, openWhatsNew, useWhatsNewSignal } from '@/lib/nav/appBarSignals';
import { FOCUS, MENU_ITEM } from '../ui';

/**
 * The account menu (Linear, Figma): who you are, Settings, Help & guides (the
 * how-to-connect guides), support chat, Sign out; the support inbox for the
 * Cue team.
 *
 * Below md it also holds what left the phone bar (owner, 2026-12-21): Ask
 * Cue, Getting started with its progress as a line, and What's new. That is
 * the account sheet of Linear's, Slack's and Instagram's phone apps, where
 * setup, help and "what changed" live behind the avatar so the bar keeps one
 * action, alerts and you. Each row opens the same panel the desktop button
 * does; nothing opens by itself.
 */

function useChecklistProgress(): { done: number; total: number } | null {
  const ob = useOnboarding();
  if (!ob.data || !showChecklist(ob.data)) return null;
  return progressOf(checklistFor(ob.data.answers, ob.data.facts));
}

/** The rows that live in the phone bar's place (md:hidden). */
function PhoneRows({ close }: { close: () => void }) {
  const progress = useChecklistProgress();
  const news = useWhatsNewSignal();
  const run = (fn: () => void) => () => { close(); fn(); };
  return (
    <div className="border-t border-[#E3E5E8] pt-1.5 md:hidden">
      <button role="menuitem" type="button" data-testid="account-ask-cue" onClick={run(() => openAskCue())} className={`${MENU_ITEM} min-h-11`}><Sparkles size={15} aria-hidden /> Ask Cue</button>
      {progress && (
        <button role="menuitem" type="button" data-testid="account-checklist" onClick={run(openChecklist)}
          aria-label={`Getting started, ${progress.done} of ${progress.total} done`} className={`${MENU_ITEM} min-h-11`}>
          <ListChecks size={15} aria-hidden />
          <span className="min-w-0 flex-1">
            <span className="flex items-baseline justify-between gap-2"><span>Getting started</span><span className="text-[12px] tabular-nums text-[#4A4E55]">{progress.done} of {progress.total}</span></span>
            <span aria-hidden className="mt-1 block h-1 overflow-hidden rounded-full bg-[#E3E5E8]">
              <span className="block h-full rounded-full bg-black" style={{ width: `${Math.round((progress.done / Math.max(1, progress.total)) * 100)}%` }} />
            </span>
          </span>
        </button>
      )}
      {news.shown && (
        <button role="menuitem" type="button" data-testid="account-whats-new" onClick={run(openWhatsNew)}
          aria-label={news.unread ? `What's new, ${news.unread} new` : "What's new"} className={`${MENU_ITEM} min-h-11`}>
          <Gift size={15} aria-hidden /> <span className="flex-1">What&apos;s new</span>
          {news.unread > 0 && <span aria-hidden className="h-2 w-2 rounded-full bg-black" />}
        </button>
      )}
    </div>
  );
}

function useOutsideClose(open: boolean, close: () => void) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) close(); };
    document.addEventListener('mousedown', away);
    return () => document.removeEventListener('mousedown', away);
  }, [open, close]);
  return ref;
}

export function AccountMenu() {
  const { user } = useUserProfile();
  // The last known face while the profile loads (lib/app/barCache.ts), never a placeholder letter that then changes.
  const me = useBarCache<{ name: string; picture?: string }>('me', user ? { name: user.name, picture: user.picture } : undefined);
  const [staff, setStaff] = useState(false);
  useEffect(() => { if (user) void isSupportStaff().then(setStaff); }, [user]);
  const { logout } = useAuth();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [close] = useState(() => () => setOpen(false));
  const ref = useOutsideClose(open, close);
  const menu = useFocusScope(open, close, { trap: false });
  const news = useWhatsNewSignal();
  const item = `${MENU_ITEM} max-md:min-h-11`;
  return (
    <div ref={ref} className="relative">
      <button type="button" onClick={() => setOpen((o) => !o)} aria-haspopup="menu" aria-expanded={open} aria-label="Account menu"
        className={`relative grid place-items-center rounded-full max-md:h-11 max-md:w-11 ${FOCUS}`}>
        {me ? <Avatar name={me.name || 'You'} src={me.picture} size="sm" className="max-md:!h-8 max-md:!w-8 max-md:!text-[13px]" /> : <span aria-hidden className="block h-9 w-9 rounded-full bg-[#E3E5E8] max-md:h-8 max-md:w-8" />}
        {news.unread > 0 && <span aria-hidden data-testid="account-dot" className="absolute right-0.5 top-0.5 h-2.5 w-2.5 rounded-full bg-black ring-2 ring-white md:hidden" />}
      </button>
      {open && (
        <div ref={menu} role="menu" aria-label="Account" onKeyDown={(e) => rovingKeyDown(e, '[role="menuitem"]', { orientation: 'vertical' })}
          className="absolute right-0 top-full z-40 mt-2 w-64 rounded-[16px] border-2 border-black bg-white p-1.5 shadow-[0_4px_0_0_#000] max-md:w-[min(300px,calc(100vw-32px))]">
          <div className="px-3 pb-2 pt-1.5">
            <p className="truncate text-[15px] font-semibold">{user?.name}</p>
            <p className="truncate text-[13px] text-[#6B6F76]">{user?.email}</p>
          </div>
          <PhoneRows close={close} />
          <div className="border-t border-[#E3E5E8] pt-1.5">
            <Link role="menuitem" href="/dashboard/settings" onClick={close} className={item}><Settings size={15} aria-hidden /> Settings</Link>
            <Link role="menuitem" href="/help/connect" onClick={close} className={item}><BookOpen size={15} aria-hidden /> Help &amp; guides</Link>
            <button role="menuitem" type="button" onClick={() => { close(); openSupportChat(); }} className={item}><LifeBuoy size={15} aria-hidden /> Talk to a person</button>
            {staff && <Link role="menuitem" href="/support/inbox" onClick={close} className={item}><Inbox size={15} aria-hidden /> Support inbox</Link>}
            {staff && <Link role="menuitem" href="/admin" onClick={close} className={item}><Shield size={15} aria-hidden /> Admin</Link>}
            <button role="menuitem" type="button" onClick={() => void logout().then(() => router.replace('/signin'))} className={item}><LogOut size={15} aria-hidden /> Sign out</button>
          </div>
        </div>
      )}
    </div>
  );
}
