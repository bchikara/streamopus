'use client';

import type { CSSProperties, ReactNode } from 'react';
import { X } from 'lucide-react';
import { ICON_BTN_SM } from '../ui';
import { compact } from '@/lib/social/insightsFormat';
import { signed, type ChannelRow, type CompetitorPlatform } from '@/lib/social/audienceApi';

/**
 * One followed (or own) account in the competitors table. The columns are
 * the platform's own public numbers (Metricool's per-network competitor
 * tables): YouTube subscribers, average views, uploads, total views;
 * Instagram followers, average likes + comments, posts; X followers and
 * posts. A number a platform does not give has no column, never a zero.
 */

const change = (n: number | null): string => signed(n, compact) || 'n/a';
const sub = (text: string, testId?: string) => <span className="block text-[12px] text-[#6B6F76]" data-testid={testId}>{text}</span>;

interface Column { head: string; cell: (r: ChannelRow) => ReactNode }

const followers = (label: string): Column => ({
  head: label,
  cell: (r) => <>{r.latest ? (r.latest.subscribers !== undefined ? compact(r.latest.subscribers) : 'hidden') : 'not read yet'}{sub(`${change(r.change7.subscribers)} 7 d`, 'competitor-change')}</>,
});

export const COLUMNS: Record<CompetitorPlatform, Column[]> = {
  youtube: [
    followers('Subscribers'),
    { head: 'Avg views, last 10', cell: (r) => (r.latest?.avgViews !== undefined ? compact(r.latest.avgViews) : 'n/a') },
    { head: 'Uploads', cell: (r) => (r.latest ? <>{compact(r.latest.videos)}{sub(`${r.latest.recentUploads} in 30 d`)}</> : '') },
    { head: 'Total views', cell: (r) => (r.latest ? <>{compact(r.latest.views)}{sub(`${change(r.change30.views)} 30 d`)}</> : '') },
  ],
  instagram: [
    followers('Followers'),
    { head: 'Avg likes + comments, last 10', cell: (r) => (r.latest?.avgEngagement !== undefined ? compact(r.latest.avgEngagement) : 'n/a') },
    { head: 'Posts', cell: (r) => (r.latest ? <>{compact(r.latest.videos)}{sub(`${r.latest.recentUploads} in 30 d`)}</> : '') },
  ],
  x: [
    followers('Followers'),
    { head: 'Posts', cell: (r) => (r.latest ? <>{compact(r.latest.videos)}{sub(`${change(r.change30.videos)} 30 d`)}</> : '') },
  ],
};

/** The table's columns on wide screens: name, the platform's numbers, trend, remove. */
export const gridStyle = (platform: CompetitorPlatform): CSSProperties => ({ '--cols': `minmax(0,1.4fr) repeat(${COLUMNS[platform].length},minmax(0,0.8fr)) 104px 40px` } as CSSProperties);
export const GRID = 'sm:[grid-template-columns:var(--cols)]';

function Spark({ row }: { row: ChannelRow }) {
  const pts = row.series.map((p) => p.subscribers).filter((v): v is number => typeof v === 'number');
  if (pts.length < 2) return <span className="text-[12px] text-[#6B6F76]">{row.series.length ? 'one day so far' : ''}</span>;
  const min = Math.min(...pts);
  const span = Math.max(1, Math.max(...pts) - min);
  const d = pts.map((v, i) => `${i === 0 ? 'M' : 'L'}${((i / (pts.length - 1)) * 96).toFixed(1)},${(22 - ((v - min) / span) * 20).toFixed(1)}`).join('');
  const what = row.platform === 'youtube' ? 'Subscribers' : 'Followers';
  return <svg width={96} height={24} role="img" aria-label={`${what} over ${pts.length} days`} data-testid="competitor-spark"><path d={d} fill="none" stroke={row.own ? '#000' : '#257DE0'} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" /></svg>;
}

export function CompetitorRow({ row, canEdit, onRemove }: { row: ChannelRow; canEdit: boolean; onRemove: (r: ChannelRow) => void }) {
  const cols = COLUMNS[row.platform];
  return (
    <li data-testid="competitor-row" data-own={row.own ? 'yes' : 'no'} style={gridStyle(row.platform)} className={`grid grid-cols-[minmax(0,1fr)_auto] gap-3 px-4 py-3 sm:items-center ${GRID}`}>
      <div className="min-w-0">
        <p className="truncate text-[15px] font-medium">{row.title}{row.own && <span className="ml-2 rounded-full bg-black px-2 py-0.5 text-[11px] font-medium text-white">You</span>}</p>
        <p className="truncate text-[12px] text-[#6B6F76]">{row.handle ?? row.channelId}{row.error ? ` · ${row.error}` : ''}</p>
      </div>
      {cols.map((c, i) => (
        <p key={c.head} className={`text-[14px] tabular-nums ${i === 0 ? '' : 'hidden sm:block'}`}>{i === 0 && <span className="text-[#6B6F76] sm:hidden">{c.head} </span>}{c.cell(row)}</p>
      ))}
      <div className="hidden sm:block"><Spark row={row} /></div>
      {canEdit && row.id ? <button type="button" aria-label={`Stop following ${row.title}`} onClick={() => onRemove(row)} className={ICON_BTN_SM}><X size={16} aria-hidden /></button> : <span className="hidden sm:block" />}
    </li>
  );
}
