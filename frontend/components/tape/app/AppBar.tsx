'use client';

import Link from 'next/link';
import { Search } from 'lucide-react';
import { Avatar } from '@/components/cue/Avatar';
import { useUserProfile } from '@/contexts/UserProfileContext';
import { Wordmark } from '../SiteChrome';

/**
 * The bar above every place outside the studio. Three places, not a menu of
 * pages (docs/APP_STRUCTURE_RESEARCH.md): Today (start, up next, what needs
 * you), Library (everything you've recorded) and Setups (saved go-live
 * kits). Everything else is reached from the thing it belongs to, or with ⌘K.
 */

const FOCUS = 'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-black';

export type Place = 'today' | 'library' | 'setups';

export function AppBar({ current, onSearch }: { current: Place; onSearch?: () => void }) {
  const { user } = useUserProfile();
  const link = (place: Place, href: string, label: string) => (
    <Link href={href} aria-current={current === place ? 'page' : undefined} className={`rounded ${current === place ? 'font-medium text-black' : 'hover:text-black'} ${FOCUS}`}>{label}</Link>
  );
  return (
    <header className="sticky top-0 z-30 border-b border-[#E3E5E8] bg-white/90 backdrop-blur">
      <div className="mx-auto flex h-16 max-w-[1240px] items-center justify-between gap-4 px-5 sm:px-8">
        <div className="flex items-center gap-8">
          <Link href="/" aria-label="Cue home" className={`rounded ${FOCUS}`}><Wordmark className="!text-[22px]" /></Link>
          <nav aria-label="Studio" className="flex items-center gap-6 text-[15px] text-[#4A4E55]">
            {link('today', '/dashboard', 'Today')}
            {link('library', '/dashboard/library', 'Library')}
            {link('setups', '/dashboard/setups', 'Setups')}
          </nav>
        </div>
        <div className="flex items-center gap-3">
{onSearch && (
          <button type="button" onClick={onSearch} className={`flex items-center gap-2 rounded-full border border-[#E3E5E8] px-3 py-1.5 text-[14px] text-[#6B6F76] hover:border-black hover:text-black ${FOCUS}`}>
            <Search size={15} /> <span className="hidden sm:inline">Search</span> <kbd aria-hidden className="rounded border border-[#C9CDD2] px-1 text-[12px]">⌘K</kbd>
          </button>
          )}
          <Link href="/dashboard/profile" aria-label="Your profile" className={`rounded-full ${FOCUS}`}><Avatar name={user?.name || 'You'} src={user?.picture} size="sm" /></Link>
        </div>
      </div>
    </header>
  );
}
