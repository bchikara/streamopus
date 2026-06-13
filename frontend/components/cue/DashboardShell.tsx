'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { LayoutGrid, Clapperboard, Radio, BarChart3, Sprout, User, Settings, PanelLeftClose, PanelLeft, type LucideIcon } from 'lucide-react';
import { Avatar } from './Avatar';

/**
 * Cue DashboardShell — calm flat near-black app frame (collapsible sidebar +
 * topbar). No mesh: this is a working/data UI, so surfaces stay solid. The
 * sidebar collapses to an icon rail; the choice persists in localStorage.
 */

type NavItem = { href: string; label: string; icon: LucideIcon };

const NAV: NavItem[] = [
  { href: '/dashboard', label: 'Overview', icon: LayoutGrid },
  { href: '/dashboard/projects', label: 'Studios', icon: Clapperboard },
  { href: '/dashboard/analytics', label: 'Analytics', icon: BarChart3 },
  { href: '/dashboard/grow', label: 'Grow', icon: Sprout },
  { href: '/dashboard/hosting', label: 'Hosting', icon: Radio },
  { href: '/dashboard/profile', label: 'Profile', icon: User },
  { href: '/dashboard/settings', label: 'Settings', icon: Settings },
];

const STORAGE_KEY = 'cue:sidebar-collapsed';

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
  const [collapsed, setCollapsed] = useState(false);

  // Restore persisted preference (after mount to avoid hydration mismatch).
  useEffect(() => {
    try {
      setCollapsed(localStorage.getItem(STORAGE_KEY) === '1');
    } catch { /* ignore */ }
  }, []);

  const toggle = () => {
    setCollapsed((c) => {
      const next = !c;
      try {
        localStorage.setItem(STORAGE_KEY, next ? '1' : '0');
        // Notify same-tab listeners (e.g. full-bleed modals that offset by the
        // sidebar width); the native 'storage' event only fires across tabs.
        window.dispatchEvent(new Event('cue:sidebar-toggle'));
      } catch { /* ignore */ }
      return next;
    });
  };

  return (
    <div className="min-h-screen bg-cue-bg font-body text-cue-text">
      {/* SIDEBAR */}
      <aside
        className={`fixed inset-y-0 left-0 z-30 hidden flex-col border-r border-white/[0.06] bg-cue-surface transition-[width] duration-200 ease-out lg:flex ${
          collapsed ? 'w-[68px]' : 'w-60'
        }`}
      >
        {/* brand + collapse toggle */}
        <div className={`flex h-16 items-center border-b border-white/[0.06] ${collapsed ? 'justify-center px-0' : 'justify-between px-5'}`}>
          <Link href="/" className="flex items-center gap-2.5 overflow-hidden">
            <span className="grid h-8 w-8 flex-shrink-0 place-items-center rounded-lg bg-cue-lime font-display text-base font-semibold text-cue-bg">C</span>
            {!collapsed && <span className="font-display text-xl font-medium tracking-tight">Cue</span>}
          </Link>
          {!collapsed && (
            <button onClick={toggle} aria-label="Collapse sidebar" className="rounded-cue p-1.5 text-cue-faint transition-colors hover:bg-white/[0.05] hover:text-cue-text focus:outline-none focus-visible:ring-2 focus-visible:ring-cue-lime/40">
              <PanelLeftClose size={18} />
            </button>
          )}
        </div>

        {/* expand button when collapsed (sits under brand) */}
        {collapsed && (
          <button onClick={toggle} aria-label="Expand sidebar" className="mx-auto mt-2 grid h-9 w-9 place-items-center rounded-cue text-cue-faint transition-colors hover:bg-white/[0.05] hover:text-cue-text focus:outline-none focus-visible:ring-2 focus-visible:ring-cue-lime/40">
            <PanelLeft size={18} />
          </button>
        )}

        <nav className="flex-1 space-y-1 p-3">
          {NAV.map((item) => {
            const active = pathname === item.href || (item.href !== '/dashboard' && pathname.startsWith(item.href));
            const Icon = item.icon;
            return (
              <Link
                key={item.href}
                href={item.href}
                title={collapsed ? item.label : undefined}
                className={`flex items-center rounded-cue py-2.5 text-sm font-medium transition-colors ${
                  collapsed ? 'justify-center px-0' : 'gap-3 px-3'
                } ${active ? 'bg-cue-lime/10 text-cue-lime' : 'text-cue-muted hover:bg-white/[0.04] hover:text-cue-text'}`}
              >
                <Icon size={18} strokeWidth={1.75} className="flex-shrink-0" />
                {!collapsed && item.label}
              </Link>
            );
          })}
        </nav>

        <div className="border-t border-white/[0.06] p-3">
          <Link
            href="/dashboard/profile"
            title={collapsed ? (user?.name || 'Creator') : undefined}
            className={`flex items-center rounded-cue py-2.5 transition-colors hover:bg-white/[0.04] ${collapsed ? 'justify-center px-0' : 'gap-3 px-3'}`}
          >
            <Avatar name={user?.name || 'Creator'} src={user?.avatar} size="sm" />
            {!collapsed && (
              <div className="min-w-0">
                <div className="truncate text-sm font-medium text-cue-text">{user?.name || 'Creator'}</div>
                <div className="text-xs text-cue-faint">View profile</div>
              </div>
            )}
          </Link>
        </div>
      </aside>

      {/* MAIN — left padding tracks sidebar width */}
      <div className={`transition-[padding] duration-200 ease-out ${collapsed ? 'lg:pl-[68px]' : 'lg:pl-60'}`}>
        {bleed ? (
          // Full-bleed: page owns its layout (mesh hero, etc.)
          <main>{children}</main>
        ) : (
          <>
            {/* TOPBAR — inner row capped to the shared content width so it lines
                up with <main>; the bar/border still spans full width. */}
            <header className="sticky top-0 z-20 border-b border-white/[0.06] bg-cue-bg/80 backdrop-blur-xl">
              <div className="mx-auto flex h-16 max-w-[1320px] items-center justify-between px-6">
                <h1 className="font-display text-2xl font-medium tracking-tight">{title}</h1>
                <div className="flex items-center gap-3">{action}</div>
              </div>
            </header>
            {/* One shared content width across all standard pages (list, detail,
                schedule, …) so layouts stay consistent and don't sprawl wide. */}
            <main className="mx-auto max-w-[1320px] px-6 py-8">{children}</main>
          </>
        )}
      </div>
    </div>
  );
}
