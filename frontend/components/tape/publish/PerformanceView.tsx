'use client';

import { useState } from 'react';
import Link from 'next/link';
import { Download, Loader2 } from 'lucide-react';
import { BTN_SECONDARY, FOCUS, SEGMENT, SEGMENTED } from '../ui';
import { useApiData, type ApiData } from '@/lib/net/useApiData';
import { rangeStart, readAgo, shortDay, todayUtc } from '@/lib/social/insightsFormat';
import { downloadPerformanceCsv, loadPerformance, type Performance } from '@/lib/social/performanceApi';
import { LoadFailed } from '../states/LoadFailed';
import { RowsSkeleton } from '../states/Skeleton';
import { PostsTable, RollupTable, TopList, WhatWorkedCard } from './PerformanceParts';

/**
 * Publish > Performance: every post and clip across platforms in one view.
 * Patterns: Stripe's dashboard (one range control drives everything, export
 * sits next to it, the freshness of the numbers is said in one line);
 * YouTube Studio (top content ranked, then the full table; "what's working"
 * in plain sentences); Metricool (rollups per network, best posting time).
 * Results stays the per-platform charts and the score check; this page is
 * the cross-platform table. Viewers read it; the CSV is for editors and up.
 */

const RANGES = [7, 28, 90, 365] as const;

export function PerformanceView() {
  const [days, setDays] = useState<(typeof RANGES)[number]>(28);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const to = todayUtc(Date.now());
  const from = rangeStart(to, days);
  const q = useApiData<Performance>(`performance:${from}:${to}`, () => loadPerformance(from, to));
  const csv = async () => {
    setBusy(true); setProblem('');
    const err = await downloadPerformanceCsv(from, to);
    setBusy(false);
    if (err) setProblem(err);
  };
  return (
    <div className="mt-10 space-y-10" data-testid="performance-view">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div role="radiogroup" aria-label="Range" className={SEGMENTED}>
          {RANGES.map((d) => (
            <button key={d} type="button" role="radio" aria-checked={days === d} onClick={() => setDays(d)} className={SEGMENT}>{d === 365 ? '12 months' : `${d} days`}</button>
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-3">
          {q.data && <p className="text-[14px] text-[#4A4E55]">{shortDay(q.data.range.from)} to {shortDay(q.data.range.to)} · {readAgo(q.data.lastReadAt, Date.now())}</p>}
          {q.data?.canExport && (
            <button type="button" onClick={() => void csv()} disabled={busy} className={BTN_SECONDARY} data-testid="performance-csv">
              {busy ? <Loader2 size={15} className="animate-spin" aria-hidden /> : <Download size={15} aria-hidden />}Download CSV
            </button>
          )}
        </div>
      </div>
      {problem && <p role="alert" className="text-[14px] text-[#C42A14]">{problem}</p>}
      <Body q={q} />
    </div>
  );
}

function Body({ q }: { q: ApiData<Performance> }) {
  if (q.error && !q.data) return <LoadFailed error={q.error} what="content performance" onRetry={q.retry} />;
  if (!q.data) return <RowsSkeleton label="Loading content performance" rows={5} />;
  const p = q.data;
  if (!p.rows.length) {
    return (
      <div className="rounded-[20px] bg-[#F6F7F8] p-6" data-testid="performance-empty">
        <p className="text-[16px] font-medium">No published posts in this range.</p>
        <p className="mt-1 text-[15px] text-[#4A4E55]">Once posts go out from Cue and their results are read, each one shows here with views, watch time, likes, comments, shares and link clicks. <Link href="/dashboard/publish" className={`font-semibold underline ${FOCUS}`}>Make a post</Link></p>
      </div>
    );
  }
  return (
    <>
      <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <WhatWorkedCard worked={p.worked} />
        <TopList rows={p.top} />
      </div>
      <RollupTable title="By platform" firstCol="Platform" rows={p.platforms} />
      <RollupTable title="By show" firstCol="Show" rows={p.shows} />
      <PostsTable rows={p.rows} />
      <p className="text-[13px] text-[#6B6F76]">Numbers are what each post gained in the range; a dash means the platform does not give that number. Posting times are in {p.timeZone}.</p>
    </>
  );
}
