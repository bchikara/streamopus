'use client';

import { useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { Modal } from '@/components/cue/Modal';
import { BTN_SECONDARY, FOCUS, ICON_BTN_SM } from '../ui';
import type { Post } from '@/lib/social/socialApi';
import { gridRange, monthGrid, MONTHS, postTime, type DayCell } from '@/lib/social/calendar';
import { statusWords } from '@/lib/social/postStatus';
import { browserZone, zoneAbbr, zonedParts } from '@/lib/social/zoned';
import { usePosts } from '@/lib/social/usePublishing';
import { LoadFailed } from '../states/LoadFailed';
import { asLoadError } from '@/lib/net/loadError';
import { PostRow } from './PostRow';

/**
 * The planner's month view (Later's and Metricool's calendar): each day shows
 * its posts as a platform mark, time and title, with failures in red; a day
 * opens as a list where every post can be edited, moved, cancelled or tried
 * again (no drag to move: a keyboard and phone can do everything from the
 * day list). Times are in the viewer's zone, named in the header.
 */

const WEEK = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const DOT: Record<string, string> = { failed: 'bg-[#FF3B1F]', done: 'bg-[#C7F000]', busy: 'bg-black', quiet: 'bg-[#C9CDD2]', held: 'bg-[#E8A800]' };

function Cell({ cell, onOpen }: { cell: DayCell<Post>; onOpen: () => void }) {
  const shown = cell.posts.slice(0, 3);
  const label = `${cell.key}: ${cell.posts.length} post${cell.posts.length === 1 ? '' : 's'}`;
  return (
    <button type="button" onClick={onOpen} disabled={!cell.posts.length} aria-label={label} data-testid="calendar-day"
      className={`flex min-h-[64px] flex-col items-stretch gap-1 border-[#E3E5E8] p-1.5 text-left sm:min-h-[108px] ${cell.inMonth ? 'bg-white' : 'bg-[#F6F7F8] text-[#6B6F76]'} enabled:hover:bg-[#F6F7F8] ${FOCUS}`}>
      <span className={`self-start rounded-full px-1.5 text-[13px] font-medium ${cell.today ? 'bg-black text-white' : ''}`}>{cell.day}</span>
      <span className="hidden flex-col gap-1 sm:flex">
        {shown.map((p) => {
          const w = statusWords(p);
          return (
            <span key={p.id} className="flex min-w-0 items-center gap-1 text-[12px]">
              <span aria-hidden className={`h-2 w-2 shrink-0 rounded-full ${DOT[w.tone]}`} />
              <span className="shrink-0 tabular-nums text-[#4A4E55]">{new Date(postTime(p)).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}</span>
              <span className="truncate">{p.title || p.source.name}</span>
            </span>
          );
        })}
        {cell.posts.length > 3 && <span className="text-[12px] text-[#4A4E55]">+{cell.posts.length - 3} more</span>}
      </span>
      {cell.posts.length > 0 && <span className="text-[12px] font-medium sm:hidden">{cell.posts.length}</span>}
    </button>
  );
}

export function CalendarView() {
  const tz = browserZone();
  const now = Date.now();
  const today = zonedParts(now, tz);
  const [ym, setYm] = useState({ year: today.year, month: today.month });
  const range = useMemo(() => gridRange(ym.year, ym.month), [ym.year, ym.month]);
  const { posts, error, reload } = usePosts(undefined, range);
  const [openDay, setOpenDay] = useState<string | null>(null);
  const cells = useMemo(() => monthGrid(ym.year, ym.month, posts ?? [], tz, now), [ym.year, ym.month, posts, tz, now]);
  const move = (d: number) => setYm((x) => { const m = x.month + d; return m < 1 ? { year: x.year - 1, month: 12 } : m > 12 ? { year: x.year + 1, month: 1 } : { year: x.year, month: m }; });
  const day = cells.find((c) => c.key === openDay);

  if (error && !posts) return <div className="mt-10"><LoadFailed error={asLoadError(error)} what="your posts" onRetry={() => { void reload(); }} /></div>;
  return (
    <section aria-label="Calendar" className="mt-8">
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <button type="button" aria-label="Previous month" onClick={() => move(-1)} className={ICON_BTN_SM}><ChevronLeft size={18} aria-hidden /></button>
        <button type="button" aria-label="Next month" onClick={() => move(1)} className={ICON_BTN_SM}><ChevronRight size={18} aria-hidden /></button>
        <h2 className="font-tape-display text-[24px] font-medium">{MONTHS[ym.month - 1]} {ym.year}</h2>
        <button type="button" onClick={() => setYm({ year: today.year, month: today.month })} className={`ml-1 ${BTN_SECONDARY}`}>Today</button>
        <span className="ml-auto text-[13px] text-[#6B6F76]">Times in {tz.replace(/_/g, ' ')} ({zoneAbbr(now, tz)})</span>
      </div>
      <div className="overflow-hidden rounded-[20px] border-[1.5px] border-black">
        <div className="grid grid-cols-7 border-b border-[#E3E5E8] bg-white text-[13px] font-semibold text-[#4A4E55]">{WEEK.map((d) => <span key={d} className="px-2 py-1.5">{d}</span>)}</div>
        <div className="grid grid-cols-7 gap-px bg-[#E3E5E8]">{cells.map((c) => <Cell key={c.key} cell={c} onOpen={() => setOpenDay(c.key)} />)}</div>
      </div>
      {day && (
        <Modal open onClose={() => setOpenDay(null)} title={new Date(`${day.key}T12:00:00Z`).toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', timeZone: 'UTC' })} maxWidth="max-w-2xl">
          <ul className="divide-y divide-[#E3E5E8]">{day.posts.map((p) => <PostRow key={p.id} post={p} onChange={() => { void reload(); }} />)}</ul>
        </Modal>
      )}
    </section>
  );
}

