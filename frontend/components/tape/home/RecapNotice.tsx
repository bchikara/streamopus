'use client';

import { useState } from 'react';
import Link from 'next/link';
import { ClipboardList, X } from 'lucide-react';
import { useApiData } from '@/lib/net/useApiData';
import { loadNotifications, markNotificationsRead, type AppNotification } from '@/lib/notifications/api';
import { logger } from '@/lib/logger';
import { BTN_PRIMARY_SM, FOCUS } from '../ui';

/**
 * Today: "your show ended, here is the recap" when a producer ended it while
 * the host was away (backend services/recap/hostRecapNotice.ts). Riverside
 * and StreamYard land the host on the recap when they press End; a host who
 * never pressed End gets the same card here, once per show, until it is
 * opened or dismissed (both mark the inbox line read). Calm, not an alert.
 */

const recapsOf = (lines: AppNotification[]): AppNotification[] => lines.filter((n) => n.kind === 'show_recap' && !n.read && n.link?.startsWith('/dashboard/recap/')).slice(0, 2);

export function RecapNotice() {
  const q = useApiData('notifications:recaps', () => loadNotifications());
  const [gone, setGone] = useState<string[]>([]);
  const lines = recapsOf(q.data?.notifications ?? []).filter((n) => !gone.includes(n.id));
  if (!lines.length) return null;
  const done = (id: string) => {
    setGone((g) => [...g, id]);
    void markNotificationsRead({ ids: [id] }).catch((e: unknown) => logger.warn('Recap notice not marked read', e));
  };
  return (
    <div className="mb-8 space-y-3">
      {lines.map((n) => (
        <div key={n.id} className="flex flex-wrap items-center gap-4 rounded-[20px] border-2 border-black bg-white px-5 py-4 shadow-[0_4px_0_0_#000]" data-testid="recap-notice">
          <ClipboardList size={20} aria-hidden />
          <div className="min-w-0 flex-1">
            <p className="text-[16px] font-medium">{n.title}</p>
            {n.body && <p className="text-[14px] text-[#4A4E55]">{n.body}</p>}
          </div>
          <Link href={n.link ?? '/dashboard'} onClick={() => done(n.id)} className={BTN_PRIMARY_SM}>See the recap</Link>
          <button type="button" onClick={() => done(n.id)} aria-label="Dismiss" className={`grid h-9 w-9 place-items-center rounded-full hover:bg-[#F6F7F8] ${FOCUS}`}><X size={16} aria-hidden /></button>
        </div>
      ))}
    </div>
  );
}
