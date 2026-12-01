'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Inbox, LifeBuoy, LogOut, Search, Settings } from 'lucide-react';
import { SupportChat, openSupportChat } from '@/components/support';
import { isSupportStaff } from '@/lib/support/inboxApi';
import { useAuth } from '@/contexts/auth';
import { useGlobalSearch } from './GlobalSearch';
import { Avatar } from '@/components/cue/Avatar';
import { useUserProfile } from '@/contexts/UserProfileContext';
import { Wordmark } from '../SiteChrome';
import { NotificationBell } from './NotificationBell';
import { useFocusScope } from '@/lib/a11y/useFocusScope';
import { rovingKeyDown } from '@/lib/a11y/roving';
import { FOCUS, FOCUS_INSET } from '../ui';
import { WorkspaceSwitcher } from './WorkspaceSwitcher';

/**
 * The bar above every place outside the studio. Three places, not a menu of
 * pages (docs/APP_STRUCTURE_RESEARCH.md): Today (start, up next, what needs
 * you), Library (everything you've recorded) and Setups (saved go-live
 * kits). Everything else is reached from the thing it belongs to, or with ⌘K.
 */

export type Place = 'today' | 'library' | 'setups';

export function AppBar({ current, onSearch }: { current?: Place; onSearch?: () => void }) {
  const link = (place: Place, href: string, label: string) => (
    <Link href={href} aria-current={current === place ? 'page' : undefined} className={`rounded ${current === place ? 'font-medium text-black' : 'hover:text-black'} ${FOCUS}`}>{label}</Link>
  );
  return (
    <header className="sticky top-0 z-30 border-b border-[#E3E5E8] bg-white/90 backdrop-blur">
      <div className="mx-auto flex h-16 max-w-[1240px] items-center justify-between gap-3 px-4 sm:gap-4 sm:px-8">
        <div className="flex min-w-0 items-center gap-3 sm:gap-6">
          <Link href="/" aria-label="Cue home" className={`shrink-0 rounded ${FOCUS}`}><Wordmark className="!text-[22px]" /></Link>
          <WorkspaceSwitcher />
          <nav aria-label="Studio" className="flex min-w-0 items-center gap-3.5 overflow-x-auto whitespace-nowrap py-1 text-[14px] text-[#4A4E55] [scrollbar-width:none] sm:gap-6 sm:overflow-visible sm:text-[15px]">
            {link('today', '/dashboard', 'Today')}
            {link('library', '/dashboard/library', 'Library')}
            {link('setups', '/dashboard/setups', 'Setups')}
          </nav>
        </div>
        <div className="flex shrink-0 items-center gap-2 sm:gap-3">
{onSearch ? (
          <SearchButton onClick={onSearch} />
        ) : <GlobalSearchButton />}
          <NotificationBell />
          <AccountMenu />
          <SupportChat page="other" trigger="none" />
        </div>
      </div>
    </header>
  );
}

/** The account menu (Linear, Figma): who you are, Settings, help, Sign out; the support inbox for the Cue team. */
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
            <button role="menuitem" type="button" onClick={() => { setOpen(false); openSupportChat(); }} className={item}><LifeBuoy size={15} aria-hidden /> Chat with support</button>
            {staff && <Link role="menuitem" href="/support/inbox" onClick={() => setOpen(false)} className={item}><Inbox size={15} aria-hidden /> Support inbox</Link>}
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
      <Search size={15} aria-hidden /> <span className="hidden sm:inline">Search</span> <kbd aria-hidden className="hidden rounded-md border border-[#C9CDD2] px-1.5 text-[12px] font-medium sm:inline">⌘K</kbd>
    </button>
  );
}

/** Pages without their own command list get the app-wide one (places, actions, shows, sessions). */
function GlobalSearchButton() {
  const search = useGlobalSearch();
  return <><SearchButton onClick={search.open} />{search.ui}</>;
}
