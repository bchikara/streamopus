'use client';

import { ExternalLink, Lightbulb } from 'lucide-react';
import { FOCUS, LIST_CARD } from '../ui';
import { metricValue } from '@/lib/social/insightsFormat';
import { PLATFORM_NAME, type SocialPlatform } from '@/lib/social/socialApi';
import { lengthLabel, pct, type PerfRow, type Rollup, type WhatWorked } from '@/lib/social/performanceApi';

/**
 * Pieces of Publish > Performance. Numbers a platform does not give show as
 * a dash, never a zero (Buffer and Metricool do the same); views and
 * impressions are never summed across platforms in one cell.
 */

export const platformName = (p: string): string => PLATFORM_NAME[p as SocialPlatform] ?? p;
const TH = 'px-3 py-2 text-left text-[13px] font-medium text-[#4A4E55] whitespace-nowrap';
const TD = 'px-3 py-2.5 text-[14px] whitespace-nowrap tabular-nums';

/** "What worked": plain sentences from the posts in the range, or what is still needed. */
export function WhatWorkedCard({ worked }: { worked: WhatWorked }) {
  return (
    <section aria-labelledby="worked-h" className="rounded-[20px] bg-[#F6F7F8] p-5" data-testid="what-worked">
      <h2 id="worked-h" className="flex items-center gap-2 text-[17px] font-semibold"><Lightbulb size={18} aria-hidden />What worked</h2>
      {!worked.enough ? (
        <p className="mt-2 text-[15px] text-[#4A4E55]">Cue compares clip length, opening line, topic and posting time once {worked.needed} posts have results in this range. {worked.posts} so far.</p>
      ) : worked.lines.length ? (
        <ul className="mt-3 space-y-2">{worked.lines.map((l) => <li key={l} className="text-[15px]">{l}</li>)}</ul>
      ) : (
        <p className="mt-2 text-[15px] text-[#4A4E55]">Nothing stands out yet: your posts did about the same whatever their length, opening, topic or posting time.</p>
      )}
      <p className="mt-3 text-[13px] text-[#6B6F76]">Each post is compared with the usual views on its own platform in this range.</p>
    </section>
  );
}

export function TopList({ rows }: { rows: PerfRow[] }) {
  if (!rows.length) return null;
  return (
    <section aria-labelledby="top-h" className="space-y-3">
      <h2 id="top-h" className="text-[17px] font-semibold">Top content</h2>
      <ol className={LIST_CARD} data-testid="top-content">
        {rows.map((r, i) => (
          <li key={r.id} className="flex items-center justify-between gap-4 px-5 py-3">
            <div className="flex min-w-0 items-center gap-3">
              <span className="w-5 shrink-0 text-right text-[14px] font-semibold tabular-nums">{i + 1}</span>
              <div className="min-w-0">
                <p className="truncate text-[15px] font-medium">{r.title}</p>
                <p className="truncate text-[13px] text-[#4A4E55]">{platformName(r.platform)} · {r.show}{r.kind === 'clip' ? ` · clip ${lengthLabel(r.lengthSec)}` : ''}</p>
              </div>
            </div>
            <span className="shrink-0 text-[15px] font-semibold tabular-nums">{metricValue('views', r.values.views ?? r.values.impressions)} <span className="text-[13px] font-normal text-[#4A4E55]">{r.values.views !== undefined ? 'views' : 'impressions'}</span></span>
          </li>
        ))}
      </ol>
    </section>
  );
}

/** Per platform or per show. */
export function RollupTable({ title, rows, firstCol }: { title: string; rows: Rollup[]; firstCol: string }) {
  if (!rows.length) return null;
  return (
    <section aria-label={title} className="space-y-3">
      <h2 className="text-[17px] font-semibold">{title}</h2>
      <div className={`${LIST_CARD} overflow-x-auto`}>
        <table className="w-full">
          <thead><tr><th className={TH}>{firstCol}</th><th className={TH}>Posts</th><th className={TH}>Views</th><th className={TH}>Impressions</th><th className={TH}>Watch time</th><th className={TH}>Retention</th><th className={TH}>Likes</th><th className={TH}>Comments</th><th className={TH}>Shares</th><th className={TH}>Link clicks</th></tr></thead>
          <tbody className="divide-y divide-[#E3E5E8]">
            {rows.map((r) => (
              <tr key={r.key}>
                <td className={`${TD} font-medium`}>{r.label}</td><td className={TD}>{r.posts}</td>
                <td className={TD}>{metricValue('views', r.totals.views)}</td><td className={TD}>{metricValue('impressions', r.totals.impressions)}</td>
                <td className={TD}>{metricValue('watchMinutes', r.totals.watchMinutes)}</td><td className={TD}>{pct(r.avgRetention)}</td>
                <td className={TD}>{metricValue('likes', r.totals.likes)}</td><td className={TD}>{metricValue('comments', r.totals.comments)}</td>
                <td className={TD}>{metricValue('shares', r.totals.shares)}</td><td className={TD}>{metricValue('clicks', r.totals.clicks)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

/** Every post and clip in the range, newest first. */
export function PostsTable({ rows }: { rows: PerfRow[] }) {
  return (
    <section aria-label="Every post" className="space-y-3">
      <h2 className="text-[17px] font-semibold">Every post <span className="text-[14px] font-normal text-[#4A4E55]">({rows.length})</span></h2>
      <div className={`${LIST_CARD} overflow-x-auto`}>
        <table className="w-full" data-testid="performance-table">
          <thead><tr><th className={TH}>Post</th><th className={TH}>Platform</th><th className={TH}>Show</th><th className={TH}>Length</th><th className={TH}>Views</th><th className={TH}>Watch time</th><th className={TH}>Retention</th><th className={TH}>Likes</th><th className={TH}>Comments</th><th className={TH}>Shares</th><th className={TH}>Link clicks</th></tr></thead>
          <tbody className="divide-y divide-[#E3E5E8]">
            {rows.map((r) => (
              <tr key={r.id} data-testid="performance-row">
                <td className={`${TD} max-w-[280px]`}>
                  <span className="flex items-center gap-1.5">
                    <span className="truncate font-medium" title={r.title}>{r.title}</span>
                    {r.url && <a href={r.url} target="_blank" rel="noopener noreferrer" aria-label={`Open ${r.title} on ${platformName(r.platform)}`} className={`shrink-0 rounded ${FOCUS}`}><ExternalLink size={13} aria-hidden /></a>}
                  </span>
                  <span className="text-[12px] text-[#6B6F76]">{new Date(r.publishedAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}{r.partial ? ' · counted from its first reading' : ''}</span>
                </td>
                <td className={TD}>{platformName(r.platform)}</td><td className={`${TD} max-w-[160px] truncate`}>{r.show}</td><td className={TD}>{r.kind === 'clip' ? lengthLabel(r.lengthSec) : 'Edit'}</td>
                <td className={TD}>{r.values.views !== undefined ? metricValue('views', r.values.views) : r.values.impressions !== undefined ? `${metricValue('impressions', r.values.impressions)} impr.` : '–'}</td>
                <td className={TD}>{metricValue('watchMinutes', r.values.watchMinutes)}</td><td className={TD}>{pct(r.retention)}</td>
                <td className={TD}>{metricValue('likes', r.values.likes)}</td><td className={TD}>{metricValue('comments', r.values.comments)}</td>
                <td className={TD}>{metricValue('shares', r.values.shares)}</td><td className={TD}>{metricValue('clicks', r.values.clicks)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
