'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { BookOpen, Clapperboard, House, Inbox, Library, LifeBuoy, LogOut, Search, Send, Settings, Shield, Wand2, type LucideIcon } from 'lucide-react';
import { SupportChat, openSupportChat } from '@/components/support';
import { isSupportStaff } from '@/lib/support/inboxApi';
import { useAuth } from '@/contexts/auth';
import { useGlobalSearch } from './GlobalSearch';
import type { Command } from '../home/CommandK';
import { Avatar } from '@/components/cue/Avatar';
import { useUserProfile } from '@/contexts/UserProfileContext';
import { Wordmark } from '../SiteChrome';
import { NotificationBell } from './NotificationBell';
import { WhatsNew } from './WhatsNew';
import { useFocusScope } from '@/lib/a11y/useFocusScope';
import { rovingKeyDown } from '@/lib/a11y/roving';
import { FOCUS, FOCUS_INSET } from '../ui';
import { WorkspaceSwitcher } from './WorkspaceSwitcher';
import { TwoStepRequiredNote } from './TwoStepRequiredNote';
import { ChecklistLauncher } from '../onboarding/ChecklistLauncher';
import { AskCueButton, AskCuePanel } from '../agent/AskCuePanel';

/**
 * The bar above every place outside the studio. Four places, not a menu of
 * pages (docs/APP_STRUCTURE_RESEARCH.md): Today (start, up next, what needs
 * you), Library (everything you've recorded), Publish (posts, comments and
 * results: Buffer's Publish / Engage / Analyze, YouTube Studio's top-level
 * Content / Comments / Analytics; owner, 2026-12-01) and Setups (saved
 * go-live kits). Everything else is reached from the thing it belongs to, or
 * with ⌘K. Tools (owner, 2026-12-19: features people cannot find; research in
 * reports/Free tools strategy for creator SaaS.md section 4) is the fifth: every
 * one-step tool (transcript, clips, captions, clean audio, chapters, translate)
 * on a new file or a recording, as Descript and Adobe Express give their tools
 * a place of their own.
 */

export type Place = 'today' | 'library' | 'publish' | 'tools' | 'setups';

const PLACES: ReadonlyArray<{ place: Place; href: string; label: string; Icon: LucideIcon }> = [
  { place: 'today', href: '/dashboard', label: 'Today', Icon: House },
  { place: 'library', href: '/dashboard/library', label: 'Library', Icon: Library },
  { place: 'publish', href: '/dashboard/publish', label: 'Publish', Icon: Send },
  { place: 'tools', href: '/dashboard/tools', label: 'Tools', Icon: Wand2 },
  { place: 'setups', href: '/dashboard/setups', label: 'Setups', Icon: Clapperboard },
];

/** `commands`: extra ⌘K entries for this page (a recording's own tools). */
export function AppBar({ current, onSearch, commands }: { current?: Place; onSearch?: () => void; commands?: Command[] }) {
  return (
    <>
      {/* Phones: solid white, no blur. A blurred bar is the containing block for position:fixed children, and below 640 px the
          notifications, What's new and Getting started panels are fixed sheets (they were sized and stacked by the 65 px bar). */}
      <header className="sticky top-0 z-30 border-b border-[#E3E5E8] bg-white sm:bg-white/90 sm:backdrop-blur">
        <div className="mx-auto flex h-16 max-w-[1240px] items-center justify-between gap-3 px-4 sm:gap-4 sm:px-8">
          <div className="flex min-w-0 items-center gap-3 sm:gap-6">
            {/* Phones: the red dot alone (as YouTube Studio and Linear mobile show a mark, not the name, beside a crowded bar). The full
                wordmark plus the workspace switcher and seven icons ran 43 px past 390 px and sat on top of Search. */}
            <Link href="/" aria-label="Cue home" className={`shrink-0 rounded ${FOCUS}`}><Wordmark className="!text-[22px] max-sm:p-2" nameClassName="max-sm:sr-only" /></Link>
            <WorkspaceSwitcher />
            <nav aria-label="Studio" className="hidden items-center gap-2.5 whitespace-nowrap text-[15px] text-[#4A4E55] md:flex lg:gap-6">
              {PLACES.map((p) => (
                <Link key={p.place} href={p.href} aria-current={current === p.place ? 'page' : undefined} className={`rounded ${current === p.place ? 'font-medium text-black' : 'hover:text-black'} ${FOCUS}`}>{p.label}</Link>
              ))}
            </nav>
          </div>
          <div className="flex shrink-0 items-center gap-1.5 sm:gap-3 md:gap-2 lg:gap-3">
            {onSearch ? <SearchButton onClick={onSearch} /> : <GlobalSearchButton commands={commands} />}
            {/* Ask Cue, the agent (components/tape/agent/AskCuePanel.tsx): also from ⌘K and a recording's "Turn into posts". */}
            <AskCueButton />
            <ChecklistLauncher />
            {/* One click to a person on every screen (prod-human-support; Intercom's always-there launcher, no bot in front). */}
            {/* Below 1024 px it is in the account menu ("Talk to a person"): with the places in the bar at 768 px, or the workspace
                switcher at 390 px, there is no room for it (it ran under Search). */}
            <button type="button" data-testid="appbar-talk-to-person" onClick={openSupportChat} aria-label="Talk to a person" title="Talk to a person"
              className={`hidden h-9 w-9 place-items-center rounded-full lg:grid text-[#4A4E55] hover:bg-[#F6F7F8] hover:text-black ${FOCUS}`}><LifeBuoy size={18} aria-hidden /></button>
            <WhatsNew />
            <NotificationBell />
            <AccountMenu />
            <SupportChat page="other" trigger="none" />
            <AskCuePanel />
          </div>
        </div>
      </header>
      <TwoStepRequiredNote />
      <PhoneTabs current={current} />
    </>
  );
}

/**
 * The four places at phone width, as a tab bar along the bottom: YouTube Studio
 * (2021: Dashboard, Content, Analytics and Comments moved out of the top-left
 * menu into a bottom bar), Linear Mobile (2025 redesign: a bottom toolbar for
 * the main areas) and Notion's phone bar. The places stay one tap away and in
 * thumb reach, each with a label under its icon; the top bar keeps the logo,
 * search, alerts and account. A hamburger menu was rejected: it hides the
 * places a phone user switches between most. Selected is the tape black pill.
 * Each tab is a fifth of the bar (78 px at 390 px) and 56 px tall (44 px
 * minimum). Below 768 px (md), since five places and the Getting started
 * launcher no longer fit the top bar between 640 and 768 px.
 * `data-app-tabs` lets globals.css keep page ends and bottom notices clear.
 */
function PhoneTabs({ current }: { current?: Place }) {
  return (
    <nav aria-label="Studio" data-app-tabs className="fixed inset-x-0 bottom-0 z-30 border-t-2 border-black bg-white pb-[env(safe-area-inset-bottom)] md:hidden">
      <ul className="grid grid-cols-5">
        {PLACES.map(({ place, href, label, Icon }) => {
          const on = current === place;
          return (
            <li key={place}>
              <Link href={href} aria-current={on ? 'page' : undefined} className={`flex h-14 flex-col items-center justify-center gap-0.5 text-[12px] ${on ? 'font-semibold text-black' : 'text-[#4A4E55]'} ${FOCUS_INSET}`}>
                <span aria-hidden className={`grid h-7 w-11 place-items-center rounded-full ${on ? 'bg-black text-white' : ''}`}><Icon size={18} strokeWidth={on ? 2.25 : 1.75} /></span>
                {label}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

/** The account menu (Linear, Figma): who you are, Settings, Help & guides (the how-to-connect guides), support chat, Sign out; the support inbox for the Cue team. */
function AccountMenu() {
  const { user } = useUserProfile();
  const [staff, setStaff] = useState(false);
  useEffect(() => { if (user) void isSupportStaff().then(setStaff); }, [user]);
  const { logout } = useAuth();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, [open]);
  const menu = useFocusScope(open, () => setOpen(false), { trap: false });
  const item = `flex w-full items-center gap-2.5 rounded-[10px] px-3 py-2 text-left text-[14px] hover:bg-[#F6F7F8] focus-visible:bg-[#F6F7F8] ${FOCUS_INSET}`;
  return (
    <div ref={ref} className="relative">
      <button type="button" onClick={() => setOpen((o) => !o)} aria-haspopup="menu" aria-expanded={open} aria-label="Account menu" className={`rounded-full ${FOCUS}`}>
        <Avatar name={user?.name || 'You'} src={user?.picture} size="sm" />
      </button>
      {open && (
        <div ref={menu} role="menu" aria-label="Account" onKeyDown={(e) => rovingKeyDown(e, '[role="menuitem"]', { orientation: 'vertical' })} className="absolute right-0 top-full z-40 mt-2 w-64 rounded-[16px] border-2 border-black bg-white p-1.5 shadow-[0_4px_0_0_#000]">
          <div className="px-3 pb-2 pt-1.5">
            <p className="truncate text-[15px] font-semibold">{user?.name}</p>
            <p className="truncate text-[13px] text-[#6B6F76]">{user?.email}</p>
          </div>
          <div className="border-t border-[#E3E5E8] pt-1.5">
            <Link role="menuitem" href="/dashboard/settings" onClick={() => setOpen(false)} className={item}><Settings size={15} aria-hidden /> Settings</Link>
            <Link role="menuitem" href="/help/connect" onClick={() => setOpen(false)} className={item}><BookOpen size={15} aria-hidden /> Help &amp; guides</Link>
            <button role="menuitem" type="button" onClick={() => { setOpen(false); openSupportChat(); }} className={item}><LifeBuoy size={15} aria-hidden /> Talk to a person</button>
            {staff && <Link role="menuitem" href="/support/inbox" onClick={() => setOpen(false)} className={item}><Inbox size={15} aria-hidden /> Support inbox</Link>}
            {staff && <Link role="menuitem" href="/admin" onClick={() => setOpen(false)} className={item}><Shield size={15} aria-hidden /> Admin</Link>}
            <button role="menuitem" type="button" onClick={() => void logout().then(() => router.replace('/signin'))} className={item}><LogOut size={15} aria-hidden /> Sign out</button>
          </div>
        </div>
      )}
    </div>
  );
}

function SearchButton({ onClick }: { onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} aria-label="Search" className={`flex items-center gap-2 rounded-full border-[1.5px] border-black px-2.5 py-1.5 text-[14px] text-[#4A4E55] hover:bg-[#F6F7F8] sm:px-3 ${FOCUS}`}>
      <Search size={15} aria-hidden /> <span className="hidden lg:inline">Search</span> <kbd aria-hidden className="hidden rounded-md border border-[#C9CDD2] px-1.5 text-[12px] font-medium lg:inline">⌘K</kbd>
    </button>
  );
}

/** Pages without their own command list get the app-wide one (places, actions, shows, sessions). */
function GlobalSearchButton({ commands }: { commands?: Command[] }) {
  const search = useGlobalSearch(commands);
  return <><SearchButton onClick={search.open} />{search.ui}</>;
}
