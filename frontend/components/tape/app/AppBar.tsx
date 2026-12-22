'use client';

import Link from 'next/link';
import { Clapperboard, House, LibraryBig, LifeBuoy, Search, Send, Wand2, type LucideIcon } from 'lucide-react';
import { SupportChat, openSupportChat } from '@/components/support';
import { useGlobalSearch } from './GlobalSearch';
import type { Command } from '../home/CommandK';
import { Wordmark } from '../SiteChrome';
import { NotificationBell } from './NotificationBell';
import { WhatsNew } from './WhatsNew';
import { AccountMenu } from './AccountMenu';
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
  { place: 'library', href: '/dashboard/library', label: 'Library', Icon: LibraryBig },
  { place: 'publish', href: '/dashboard/publish', label: 'Publish', Icon: Send },
  { place: 'tools', href: '/dashboard/tools', label: 'Tools', Icon: Wand2 },
  { place: 'setups', href: '/dashboard/setups', label: 'Setups', Icon: Clapperboard },
];

/**
 * `commands`: extra ⌘K entries for this page (a recording's own tools).
 *
 * Below md (owner, 2026-12-21: "too much crowded on mobile") the bar keeps four
 * things, as Slack, Linear and Notion do on phones: the workspace (it stands in
 * for the wordmark when there is one, globals.css [data-app-bar]), Search (⌘K,
 * which also takes "Ask Cue: ..."), notifications and the account. Ask Cue,
 * Getting started, What's new and Talk to a person move into the account menu
 * (AccountMenu.tsx), the sheet behind the avatar in Linear's and Instagram's
 * phone apps; their panels stay mounted here and open from those rows. Every
 * phone icon is the same bare 44 px button (APPBAR_ICON).
 */
export function AppBar({ current, onSearch, commands }: { current?: Place; onSearch?: () => void; commands?: Command[] }) {
  return (
    <>
      {/* Phones: solid white, no blur. A blurred bar is the containing block for position:fixed children (sheets opened from the bar). */}
      <header data-app-bar className="sticky top-0 z-30 border-b border-[#E3E5E8] bg-white sm:bg-white/90 sm:backdrop-blur">
        <div className="mx-auto flex h-16 max-w-[1240px] items-center justify-between gap-1 px-4 max-md:pr-2 md:gap-4 md:px-8">
          <div className="flex min-w-0 items-center gap-3 sm:gap-6">
            <Link href="/" aria-label="Cue home" data-app-wordmark className={`shrink-0 rounded ${FOCUS}`}><Wordmark className="!text-[22px]" /></Link>
            <WorkspaceSwitcher />
            <nav aria-label="Studio" className="hidden items-center gap-2.5 whitespace-nowrap text-[15px] text-[#4A4E55] md:flex lg:gap-6">
              {PLACES.map((p) => (
                <Link key={p.place} href={p.href} aria-current={current === p.place ? 'page' : undefined} className={`rounded ${current === p.place ? 'font-medium text-black' : 'hover:text-black'} ${FOCUS}`}>{p.label}</Link>
              ))}
            </nav>
          </div>
          <div className="flex shrink-0 items-center gap-0.5 md:gap-2 lg:gap-3">
            {onSearch ? <SearchButton onClick={onSearch} /> : <GlobalSearchButton commands={commands} />}
            {/* Ask Cue, the agent (components/tape/agent/AskCuePanel.tsx): also from ⌘K and a recording's "Turn into posts". On phones, from the account menu. */}
            <div className="max-md:hidden"><AskCueButton /></div>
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
 * The places at phone width, as a tab bar along the bottom: YouTube Studio
 * (2021: Dashboard, Content, Analytics and Comments moved out of the top-left
 * menu into a bottom bar), Linear Mobile (2025 redesign: a bottom toolbar for
 * the main areas) and Notion's phone bar. The places stay one tap away and in
 * thumb reach, each with a label under its icon. A hamburger menu was
 * rejected: it hides the places a phone user switches between most.
 *
 * Look (owner, 2026-12-21: the black-bordered bar with a black pill "doesn't
 * look good"): Material 3's navigation bar and the iOS tab bar. A 1 px light
 * divider like the top bar's, every icon the same size and stroke, the current
 * place marked by a soft lime pill behind its icon (Material 3's active
 * indicator) with a black label, the others grey. Each tab is a fifth of the
 * bar (78 px at 390 px), 57 px plus the 1 px divider, above the home indicator
 * (env(safe-area-inset-bottom), at least 10 px so labels clear rounded screen corners when no inset is reported). Below 768 px (md), since five places no
 * longer fit the top bar between 640 and 768 px. `data-app-tabs` lets
 * globals.css keep page ends and bottom notices clear (--app-tabs: 58 px).
 */
function PhoneTabs({ current }: { current?: Place }) {
  return (
    <nav aria-label="Studio" data-app-tabs className="fixed inset-x-0 bottom-0 z-30 border-t border-[#E3E5E8] bg-white/95 pb-[max(env(safe-area-inset-bottom),10px)] backdrop-blur md:hidden">
      <ul className="grid grid-cols-5">
        {PLACES.map(({ place, href, label, Icon }) => {
          const on = current === place;
          return (
            <li key={place}>
              <Link href={href} aria-current={on ? 'page' : undefined} className={`flex h-[57px] flex-col items-center justify-center gap-1 text-[12px] leading-none ${on ? 'font-semibold text-black' : 'font-medium text-[#4A4E55]'} ${FOCUS_INSET}`}>
                <span aria-hidden className={`grid h-8 w-14 place-items-center rounded-full transition-colors ${on ? 'bg-[#C7F000]/60' : ''}`}><Icon size={20} strokeWidth={1.9} /></span>
                {label}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

function SearchButton({ onClick }: { onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} aria-label="Search" className={`flex items-center gap-2 rounded-full border-[1.5px] border-black px-2.5 py-1.5 text-[14px] text-[#4A4E55] hover:bg-[#F6F7F8] max-md:h-11 max-md:w-11 max-md:justify-center max-md:border-0 max-md:p-0 max-md:text-black md:px-3 ${FOCUS}`}>
      <Search size={15} className="max-md:h-5 max-md:w-5" aria-hidden /> <span className="hidden lg:inline">Search</span> <kbd aria-hidden className="hidden rounded-md border border-[#C9CDD2] px-1.5 text-[12px] font-medium lg:inline">⌘K</kbd>
    </button>
  );
}

/** Pages without their own command list get the app-wide one (places, actions, shows, sessions). */
function GlobalSearchButton({ commands }: { commands?: Command[] }) {
  const search = useGlobalSearch(commands);
  return <><SearchButton onClick={search.open} />{search.ui}</>;
}
