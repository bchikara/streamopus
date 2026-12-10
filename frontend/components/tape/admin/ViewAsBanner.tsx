'use client';

import { useEffect, useState } from 'react';
import { Eye } from 'lucide-react';
import { endViewAs, viewAsStatus, type ViewAsState } from '@/lib/admin/adminApi';
import { logger } from '@/lib/logger';
import { BTN_SECONDARY } from '../ui';

/**
 * The strip shown on every page while a staff member views the app as
 * someone (Stripe's "Viewing as" bar, Intercom's impersonation banner): who,
 * that it is read only, the minutes left, and the way out. It sits above the
 * page, never over it, and does not go away until the view ends. The server
 * is the authority (GET /api/auth/view-as); this browser only remembers to
 * ask (`cue_view_as` in localStorage), so other people pay no extra request.
 */

const MARK = 'cue_view_as';

export function markViewAs(): void {
  try { localStorage.setItem(MARK, '1'); } catch { /* storage off: the banner then shows after the next check */ }
}
function marked(): boolean {
  try { return localStorage.getItem(MARK) === '1'; } catch { return false; }
}
function unmark(): void {
  try { localStorage.removeItem(MARK); } catch { /* nothing to clear */ }
}

const minutesLeft = (until: string): number => Math.max(0, Math.ceil((new Date(until).getTime() - Date.now()) / 60_000));

export function ViewAsBanner() {
  const [v, setV] = useState<ViewAsState | null>(null);
  const [, tick] = useState(0);
  useEffect(() => {
    if (!marked()) return;
    let live = true;
    const check = () => viewAsStatus().then((s) => { if (!live) return; setV(s); if (!s) unmark(); }).catch((e: unknown) => logger.warn('view-as status failed', e));
    void check();
    const t = window.setInterval(() => { tick((n) => n + 1); void check(); }, 30_000);
    return () => { live = false; window.clearInterval(t); };
  }, []);
  if (!v) return null;
  const end = async () => {
    await endViewAs().catch((e: unknown) => logger.warn('view-as end failed', e));
    unmark();
    window.location.assign(`/admin?user=${encodeURIComponent(v.userId)}`);
  };
  return (
    <div role="status" data-testid="view-as-banner" className="sticky top-0 z-[60] flex flex-wrap items-center gap-x-3 gap-y-2 border-b-2 border-black bg-[#C7F000] px-4 py-2 text-[14px] text-black">
      <Eye size={16} aria-hidden />
      <span className="min-w-0 flex-1"><strong>Viewing as {v.name || v.email}</strong> ({v.email}). Read only: nothing can be changed. {minutesLeft(v.until)} min left.</span>
      <button type="button" className={`${BTN_SECONDARY} !py-1`} onClick={() => void end()}>End view</button>
    </div>
  );
}
