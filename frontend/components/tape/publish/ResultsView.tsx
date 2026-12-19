'use client';

import { useState } from 'react';
import Link from 'next/link';
import { SEGMENT, SEGMENTED, BTN_PRIMARY, BTN_SECONDARY } from '../ui';
import { useApiData, type ApiData } from '@/lib/net/useApiData';
import { loadOverview, type Overview } from '@/lib/social/insightsApi';
import { rangeStart, readAgo, shortDay, todayUtc, compact } from '@/lib/social/insightsFormat';
import { PLATFORM_NAME } from '@/lib/social/socialApi';
import { comingSoonLine } from '@/lib/availability';
import { LoadFailed } from '../states/LoadFailed';
import { RowsSkeleton } from '../states/Skeleton';
import { Legend, LineChart } from './ResultsCharts';
import { NotYet, PlatformBlock, TopPosts } from './ResultsParts';
import { ScoringPanel } from './ScoringPanel';
import { PostResults } from './PostResults';

/**
 * Publish > Results: how published posts did (the Grow stage).
 *
 * Patterns: YouTube Studio and Plausible for the frame (one range control at
 * the top, a line saying how fresh the numbers are, one calm chart); Buffer
 * and Metricool for honesty across networks (each platform in its own block,
 * no cross-platform total, a metric a network does not give is said in
 * words); Linear insights for the score check (one chart and the sentence
 * it supports). Rejected: a summed "total views", pie charts, zero-filled
 * gaps. A post opens its own trend in a dialog, not a new page.
 */

const RANGES = [7, 28, 90, 365] as const;

export function ResultsView() {
  const [days, setDays] = useState<(typeof RANGES)[number]>(28);
  const [open, setOpen] = useState<string | null>(null);
  const to = todayUtc(Date.now());
  const from = rangeStart(to, days);
  const q = useApiData<Overview>(`insights:${from}:${to}`, () => loadOverview(from, to));

  return (
    <div className="mt-10 max-w-[980px] space-y-10">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div role="radiogroup" aria-label="Range" className={SEGMENTED}>
          {RANGES.map((d) => (
            <button key={d} type="button" role="radio" aria-checked={days === d} onClick={() => setDays(d)} className={SEGMENT}>{d === 365 ? '12 months' : `${d} days`}</button>
          ))}
        </div>
        {q.data && <p className="text-[14px] text-[#4A4E55]">{shortDay(q.data.range.from)} to {shortDay(q.data.range.to)} (UTC) · {readAgo(q.data.lastReadAt, Date.now())}</p>}
      </div>
      <Body q={q} onOpen={setOpen} />
      <ScoringPanel onOpen={setOpen} />
      {open && <PostResults postId={open} onClose={() => setOpen(null)} />}
    </div>
  );
}

function Body({ q, onOpen }: { q: ApiData<Overview>; onOpen: (id: string) => void }) {
  if (q.error && !q.data) return <LoadFailed error={q.error} what="your results" onRetry={q.retry} />;
  if (!q.data) return <RowsSkeleton label="Loading results" rows={4} />;
  const o = q.data;
  const live = o.platforms.filter((p) => p.ready);
  if (!o.postCount) {
    const setUp = live.some((p) => p.setUp);
    return (
      <div data-testid="results-empty" className="space-y-3 rounded-[20px] bg-[#F6F7F8] p-6 text-[15px]">
        {!setUp
          ? <p>{comingSoonLine('Publishing', 'Results show here once your posts go out from Cue.')}</p>
          : <p>Nothing published yet. Once a post is live, its views, likes and watch time show here, read from each platform every hour for the first two days.</p>}
        {setUp && <Link href="/dashboard/publish" data-testid="results-empty-action" className={BTN_PRIMARY}>Publish a post</Link>}
        <NotYet platforms={o.platforms} />
      </div>
    );
  }
  const shown = live.filter((p) => p.connected > 0 || (o.totals.find((t) => t.platform === p.platform)?.posts ?? 0) > 0);
  return (
    <>
      <div className="space-y-4">
        {shown.map((p) => <PlatformBlock key={p.platform} info={p} totals={o.totals.find((t) => t.platform === p.platform)} />)}
        <NotYet platforms={o.platforms} />
      </div>
      <DailyViews o={o} />
      <TopPosts posts={o.top} onOpen={onOpen} />
      {!o.top.length && <p className="text-[15px] text-[#4A4E55]">No readings in this range yet. New posts are read within the hour.</p>}
    </>
  );
}

function DailyViews({ o }: { o: Overview }) {
  const [table, setTable] = useState(false);
  const withData = o.series.filter((s) => s.days.some((d) => d.views !== null));
  if (!withData.length) return null;
  const names: Record<string, string> = PLATFORM_NAME;
  const series = withData.map((s) => ({ id: s.platform, label: names[s.platform], points: s.days.map((d) => ({ x: d.day, y: d.views })) }));
  return (
    <section aria-labelledby="daily-views">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 id="daily-views" className="font-tape-display text-[24px] font-medium">Views per day</h2>
          <p className="mt-1 text-[14px] text-[#4A4E55]">Each platform counts views its own way, so the lines are not added together (LinkedIn gives no views). Days between two readings share the gain evenly.</p>
        </div>
        <button type="button" onClick={() => setTable((t) => !t)} className={BTN_SECONDARY} aria-pressed={table}>{table ? 'Show chart' : 'Show as table'}</button>
      </div>
      <div className="mt-4 rounded-[20px] border-[1.5px] border-black bg-white p-4">
        {table ? <ViewsTable series={series} /> : (
          <>
            <Legend ids={series.map((s) => s.id)} names={names} />
            <div className="mt-2"><LineChart series={series} label="Views per day by platform" /></div>
          </>
        )}
      </div>
    </section>
  );
}

function ViewsTable({ series }: { series: Array<{ id: string; label: string; points: Array<{ x: string; y: number | null }> }> }) {
  const days = series[0]?.points.map((p) => p.x) ?? [];
  return (
    <div className="max-h-[320px] overflow-auto">
      <table className="w-full text-left text-[14px]">
        <caption className="sr-only">Views per day by platform</caption>
        <thead><tr><th scope="col" className="py-1.5 pr-4 font-semibold">Day</th>{series.map((s) => <th key={s.id} scope="col" className="py-1.5 pr-4 text-right font-semibold">{s.label}</th>)}</tr></thead>
        <tbody className="divide-y divide-[#E3E5E8]">
          {[...days].reverse().map((d, ri) => {
            const i = days.length - 1 - ri;
            return <tr key={d}><th scope="row" className="py-1.5 pr-4 font-normal">{shortDay(d)}</th>{series.map((s) => <td key={s.id} className="py-1.5 pr-4 text-right tabular-nums">{s.points[i].y === null ? '–' : compact(s.points[i].y as number)}</td>)}</tr>;
          })}
        </tbody>
      </table>
    </div>
  );
}
