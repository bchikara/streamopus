'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { LayoutGrid, FolderOpen, Calendar, Radio, BarChart3, Sprout, User, Settings, type LucideIcon } from 'lucide-react';
import { Avatar } from './Avatar';

/**
 * Cue DashboardShell — calm flat near-black app frame (sidebar + topbar).
 * No mesh: this is a working/data UI, so surfaces stay solid. Pages render
 * inside `children`. References cue tokens only.
 */

type NavItem = { href: string; label: string; icon: LucideIcon };

const NAV: NavItem[] = [
  { href: '/dashboard', label: 'Overview', icon: LayoutGrid },
  { href: '/dashboard/projects', label: 'Projects', icon: FolderOpen },
  { href: '/dashboard/schedule', label: 'Schedule', icon: Calendar },
  { href: '/dashboard/analytics', label: 'Analytics', icon: BarChart3 },
  { href: '/dashboard/grow', label: 'Grow', icon: Sprout },
  { href: '/dashboard/hosting', label: 'Hosting', icon: Radio },
  { href: '/dashboard/profile', label: 'Profile', icon: User },
  { href: '/dashboard/settings', label: 'Settings', icon: Settings },
];

export function DashboardShell({
  children, title, action, user, bleed = false,
}: {
  children: React.ReactNode;
  title?: string;
  action?: React.ReactNode;
  user?: { name?: string; avatar?: string };
  /** Full-bleed mode: no topbar, no main padding — the page owns its layout
   *  (used by the command-center Overview with a mesh hero). */
  bleed?: boolean;
}) {
  const pathname = usePathname();

  return (
    <div className="min-h-screen bg-cue-bg font-body text-cue-text">
      {/* SIDEBAR */}
      <aside className="fixed inset-y-0 left-0 z-30 hidden w-60 flex-col border-r border-white/[0.06] bg-cue-surface lg:flex">
        <div className="flex h-16 items-center gap-2.5 border-b border-white/[0.06] px-5">
          <span className="grid h-8 w-8 place-items-center rounded-lg bg-cue-lime font-display text-base font-semibold text-cue-bg">C</span>
          <span className="font-display text-xl font-medium tracking-tight">Cue</span>
        </div>

        <nav className="flex-1 space-y-1 p-3">
          {NAV.map((item) => {
            const active = pathname === item.href || (item.href !== '/dashboard' && pathname.startsWith(item.href));
            const Icon = item.icon;
            return (
              <Link
                key={item.href}
                href={item.href}
                className={`flex items-center gap-3 rounded-cue px-3 py-2.5 text-sm font-medium transition-colors ${
                  active ? 'bg-cue-lime/10 text-cue-lime' : 'text-cue-muted hover:bg-white/[0.04] hover:text-cue-text'
                }`}
              >
                <Icon size={18} strokeWidth={1.75} />
                {item.label}
              </Link>
            );
          })}
        </nav>

        <div className="border-t border-white/[0.06] p-3">
          <Link href="/dashboard/profile" className="flex items-center gap-3 rounded-cue px-3 py-2.5 transition-colors hover:bg-white/[0.04]">
            <Avatar name={user?.name || 'Creator'} src={user?.avatar} size="sm" />
            <div className="min-w-0">
              <div className="truncate text-sm font-medium text-cue-text">{user?.name || 'Creator'}</div>
              <div className="text-xs text-cue-faint">View profile</div>
            </div>
          </Link>
        </div>
      </aside>

      {/* MAIN */}
      <div className="lg:pl-60">
        {bleed ? (
          // Full-bleed: page owns its layout (mesh hero, etc.)
          <main>{children}</main>
        ) : (
          <>
            {/* TOPBAR */}
            <header className="sticky top-0 z-20 flex h-16 items-center justify-between border-b border-white/[0.06] bg-cue-bg/80 px-6 backdrop-blur-xl">
              <h1 className="font-display text-2xl font-medium tracking-tight">{title}</h1>
              <div className="flex items-center gap-3">{action}</div>
            </header>
            <main className="px-6 py-8">{children}</main>
          </>
        )}
      </div>
    </div>
  );
}
