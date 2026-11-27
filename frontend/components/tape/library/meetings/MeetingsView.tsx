'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { FileText, Search } from 'lucide-react';
import { EmptyState } from '../../states/EmptyState';
import { LoadFailed } from '../../states/LoadFailed';
import { RowsSkeleton } from '../../states/Skeleton';
import { FOCUS } from '../../ui';
import { meetingLength, useMeetings, type MeetingRow } from './data';
import { MeetingsAsk } from './MeetingsAsk';

/**
 * The Library's Meetings tab: every meeting you hosted, newest first, as a
 * dense list like the Sessions tab (Otter's "My conversations", Granola's
 * notes list). A meeting has no picture, so each row leads with a text mark.
 * Ask across meetings sits on top (MeetingsAsk.tsx); meetings a teammate
 * shared by link are listed too, marked Shared.
 */

function Row({ m }: { m: MeetingRow }) {
  const when = new Date(m.startedAt).toLocaleString(undefined, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
  return (
    <li>
      <Link href={`/dashboard/library/meeting/${m.id}`} className={`grid grid-cols-[48px_minmax(0,1fr)_auto] items-center gap-4 rounded-[16px] p-2 pr-4 hover:bg-[#F5F6F7] ${FOCUS}`}>
        <span className="grid h-12 w-12 place-items-center rounded-[12px] border-[1.5px] border-black bg-[#C7F000]"><FileText size={20} aria-hidden /></span>
        <span className="min-w-0">
          <span className="block truncate text-[17px] font-medium">{m.name}</span>
          <span className="block truncate text-[14px] text-[#6B6F76]">{m.people.length ? `${m.people.join(', ')} · ` : ''}{when}</span>
        </span>
        <span className="flex items-center gap-3 text-[14px] text-[#4A4E55]">
          {m.shared && <span className="rounded-full bg-[#F6F7F8] px-2.5 py-0.5 text-[13px] font-medium text-[#4A4E55]">Shared</span>}
          {m.status === 'live' && <span className="rounded-full border-[1.5px] border-black bg-white px-2.5 py-0.5 text-[13px] font-medium text-black">Still open</span>}
          <span className="tabular-nums">{meetingLength(m.durationSec)}</span>
          <span className="hidden tabular-nums sm:inline">{m.lines} line{m.lines === 1 ? '' : 's'}</span>
        </span>
      </Link>
    </li>
  );
}

export function MeetingsView() {
  const q = useMeetings();
  const [needle, setNeedle] = useState('');
  const rows = useMemo(() => {
    const n = needle.trim().toLowerCase();
    return (q.data ?? []).filter((m) => !n || `${m.name} ${m.people.join(' ')}`.toLowerCase().includes(n));
  }, [q.data, needle]);
  return (
    <section aria-label="Meetings" className="mt-10">
      <MeetingsAsk />
      <label className="mb-4 flex max-w-[360px] items-center gap-2 rounded-full border-[1.5px] border-black bg-white px-3 py-2 text-[15px] focus-within:shadow-[0_0_0_3px_#C7F000]">
        <Search size={16} className="text-[#6B6F76]" aria-hidden />
        <input value={needle} onChange={(e) => setNeedle(e.target.value)} placeholder="Filter by name or person" aria-label="Filter meetings" className="w-full min-w-0 bg-transparent outline-none placeholder:text-[#6B6F76]" />
      </label>
      {q.error && !q.data ? <LoadFailed error={q.error} what="your meetings" onRetry={q.retry} />
        : !q.data ? <RowsSkeleton label="Loading your meetings" rows={4} />
          : rows.length === 0 ? (
            q.data.length === 0
              ? <EmptyState title="No meetings yet." body="Start a meeting from Today. It is transcribed live and nothing else is saved." />
              : <EmptyState title="Nothing matches that." body="Try another word." />
          ) : <ul className="-mx-2 space-y-1">{rows.map((m) => <Row key={m.id} m={m} />)}</ul>}
    </section>
  );
}
