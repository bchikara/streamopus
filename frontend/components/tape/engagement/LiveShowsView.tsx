'use client';

import Link from 'next/link';
import { ChevronRight } from 'lucide-react';
import { FOCUS, LIST_CARD } from '../ui';
import { LoadFailed } from '../states/LoadFailed';
import { RowsSkeleton } from '../states/Skeleton';
import { EmptyState } from '../states/EmptyState';
import { useApiData } from '@/lib/net/useApiData';
import { getData } from '@/lib/net/loadError';

/**
 * Publish > Live shows: every session of yours that went on air, newest
 * first, each opening its engagement report. Twitch's Stream summary list
 * and YouTube Studio's Live tab both list past streams with a report behind
 * each one; the numbers live in the report, so the list stays a list.
 */

interface LiveShow { id: string; name: string; airedAt: string }

const readShows = (raw: unknown): LiveShow[] => (Array.isArray(raw) ? raw : []).flatMap((x: unknown) => {
  const s = x as Partial<LiveShow> | null;
  return s && typeof s.id === 'string' && typeof s.name === 'string' ? [{ id: s.id, name: s.name, airedAt: String(s.airedAt ?? '') }] : [];
});

export function LiveShowsView() {
  const q = useApiData<LiveShow[]>('engagement:list', () => getData('/api/engagement/sessions', (b) => readShows(b.sessions)));
  if (q.loading) return <div className="mt-8"><RowsSkeleton label="Loading your live shows" rows={3} frame={false} /></div>;
  if (q.error && !q.data) return <div className="mt-8"><LoadFailed error={q.error} what="your live shows" onRetry={q.retry} /></div>;
  const shows = q.data ?? [];
  if (!shows.length) {
    return <div className="mt-8"><EmptyState title="No live shows yet" body="When you go live from the studio, each show gets an engagement report here: viewers over time, chat, polls and Q&A, alerts and tips." /></div>;
  }
  return (
    <ul className={`${LIST_CARD} mt-8`} data-testid="live-shows">
      {shows.map((s) => (
        <li key={s.id}>
          <Link href={`/dashboard/engagement/${encodeURIComponent(s.id)}`} className={`flex items-center justify-between gap-3 px-4 py-3 hover:bg-[#F6F7F8] ${FOCUS}`}>
            <span className="min-w-0">
              <span className="block truncate text-[15px] font-medium">{s.name}</span>
              <span className="text-[13px] text-[#4A4E55]">{s.airedAt ? `Live ${new Date(s.airedAt).toLocaleString()}` : 'Went live'}</span>
            </span>
            <span className="flex shrink-0 items-center gap-1 text-[13px] font-medium">Engagement <ChevronRight size={15} aria-hidden /></span>
          </Link>
        </li>
      ))}
    </ul>
  );
}
