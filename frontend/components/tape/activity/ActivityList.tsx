'use client';

import { useCallback, useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { useApiData } from '@/lib/net/useApiData';
import type { ActivityEntry, ActivityPage } from '@/lib/activity/api';
import { byDay, detailOf, sentenceOf, timeOf } from '@/lib/activity/text';
import { LoadFailed } from '../states/LoadFailed';
import { LinesSkeleton } from '../states/Skeleton';
import { BTN_SECONDARY, LIST_CARD } from '../ui';

/**
 * A log of who did what, newest first, grouped by day (Figma's and Linear's
 * workspace activity, GitHub's audit log): one line per action in plain
 * words, the time on the right, a run of saves shown as one line with its
 * span. "Show more" pages back through older entries.
 */

export function useActivityPages(key: string | null, load: (before: string | null) => Promise<ActivityPage>) {
  const first = useApiData<ActivityPage>(key, () => load(null));
  const [more, setMore] = useState<ActivityEntry[]>([]);
  const [next, setNext] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  useEffect(() => { setMore([]); setNext(first.data?.next ?? null); }, [first.data]);
  const loadMore = useCallback(async () => {
    if (!next) return;
    setBusy(true); setProblem('');
    try {
      const page = await load(next);
      setMore((cur) => [...cur, ...page.entries]);
      setNext(page.next);
    } catch {
      setProblem('Older entries did not load. Try again.');
    }
    setBusy(false);
  }, [load, next]);
  const entries = first.data ? [...first.data.entries, ...more] : null;
  return { first, entries, next, busy, problem, loadMore };
}

const regionNames = (() => { try { return new Intl.DisplayNames(undefined, { type: 'region' }); } catch { return null; } })();
/** The audit log's "from where": country and device, never an address. */
export function fromOf(e: ActivityEntry): string {
  if (!e.from) return '';
  const place = e.from.country ? regionNames?.of(e.from.country) ?? e.from.country : 'Unknown location';
  return [place, e.from.device].filter(Boolean).join(' \u00b7 ');
}

function Line({ e }: { e: ActivityEntry }) {
  const detail = [detailOf(e), fromOf(e)].filter(Boolean).join(' \u2014 ');
  return (
    <li className="flex items-start gap-4 px-5 py-3" data-testid="activity-entry" data-action={e.action}>
      <div className="min-w-0 flex-1">
        <p className="text-[15px] leading-snug">{sentenceOf(e)}</p>
        {detail && <p className="mt-0.5 truncate text-[13px] text-[#4A4E55]" title={detail}>{detail}</p>}
      </div>
      <time dateTime={e.at} className="shrink-0 pt-0.5 text-[13px] tabular-nums text-[#6B6F76]">{timeOf(e)}</time>
    </li>
  );
}

interface ListProps { pages: ReturnType<typeof useActivityPages>; what: string; empty: string }

export function ActivityList({ pages, what, empty }: ListProps) {
  const { first, entries, next, busy, problem, loadMore } = pages;
  if (first.error && !first.data) return <LoadFailed error={first.error} what={what} onRetry={first.retry} />;
  if (!entries) return <div className="rounded-[20px] border-[1.5px] border-[#E3E5E8] p-5"><LinesSkeleton label={`Loading ${what}`} lines={5} /></div>;
  if (entries.length === 0) return <p className="rounded-[20px] bg-[#F6F7F8] px-5 py-4 text-[15px] text-[#4A4E55]" data-testid="activity-empty">{empty}</p>;
  return (
    <div className="space-y-6" data-testid="activity-list">
      {byDay(entries).map((g) => (
        <section key={g.day} className="space-y-2">
          <h3 className="text-[13px] font-semibold text-[#4A4E55]">{g.day}</h3>
          <ul className={LIST_CARD}>{g.entries.map((e) => <Line key={e.id} e={e} />)}</ul>
        </section>
      ))}
      {next && (
        <button type="button" onClick={() => void loadMore()} disabled={busy} className={BTN_SECONDARY}>
          {busy && <Loader2 size={14} className="animate-spin" aria-hidden />} Show older
        </button>
      )}
      {problem && <p role="status" className="text-[14px] text-black">{problem}</p>}
    </div>
  );
}
