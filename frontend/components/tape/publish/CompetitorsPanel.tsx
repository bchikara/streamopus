'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { Loader2, Plus, X } from 'lucide-react';
import { BTN_PRIMARY, FOCUS, ICON_BTN_SM, INPUT, LIST_CARD } from '../ui';
import { compact } from '@/lib/social/insightsFormat';
import { addCompetitor, getCompetitors, removeCompetitor, signed, type ChannelRow, type CompetitorsView } from '@/lib/social/audienceApi';

/**
 * Followed channels next to your own (social-demographics-competitors).
 * Metricool / vidIQ competitors pattern: one table, your channels pinned on
 * top and marked, each row with its public numbers, the 7- and 30-day change
 * and a small subscriber line; add by pasting an id, @handle or link, at most
 * 10. Numbers are read once a day; the first read after adding shows one
 * point, never a made-up line. A hidden subscriber count says "hidden".
 */

function Spark({ row }: { row: ChannelRow }) {
  const pts = row.series.map((p) => p.subscribers).filter((v): v is number => typeof v === 'number');
  if (pts.length < 2) return <span className="text-[12px] text-[#6B6F76]">{row.series.length ? 'one day so far' : ''}</span>;
  const min = Math.min(...pts);
  const span = Math.max(1, Math.max(...pts) - min);
  const d = pts.map((v, i) => `${i === 0 ? 'M' : 'L'}${((i / (pts.length - 1)) * 96).toFixed(1)},${(22 - ((v - min) / span) * 20).toFixed(1)}`).join('');
  return <svg width={96} height={24} role="img" aria-label={`Subscribers over ${pts.length} days`} data-testid="competitor-spark"><path d={d} fill="none" stroke={row.own ? '#000' : '#257DE0'} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" /></svg>;
}

const change = (n: number | null): string => signed(n, compact) || 'n/a';

function Row({ row, canEdit, onRemove }: { row: ChannelRow; canEdit: boolean; onRemove: (r: ChannelRow) => void }) {
  const l = row.latest;
  return (
    <li data-testid="competitor-row" data-own={row.own ? 'yes' : 'no'} className="grid grid-cols-[minmax(0,1fr)_auto] gap-3 px-4 py-3 sm:grid-cols-[minmax(0,1.4fr)_repeat(4,minmax(0,0.8fr))_104px_40px] sm:items-center">
      <div className="min-w-0">
        <p className="truncate text-[15px] font-medium">{row.title}{row.own && <span className="ml-2 rounded-full bg-black px-2 py-0.5 text-[11px] font-medium text-white">You</span>}</p>
        <p className="truncate text-[12px] text-[#6B6F76]">{row.handle ?? row.channelId}{row.error ? ` · ${row.error}` : ''}</p>
      </div>
      <p className="text-[14px] tabular-nums"><span className="sm:hidden text-[#6B6F76]">Subscribers </span>{l ? (l.subscribers !== undefined ? compact(l.subscribers) : 'hidden') : 'not read yet'}<span className="block text-[12px] text-[#6B6F76]" data-testid="competitor-change">{change(row.change7.subscribers)} 7 d</span></p>
      <p className="hidden text-[14px] tabular-nums sm:block">{l?.avgViews !== undefined ? compact(l.avgViews) : 'n/a'}</p>
      <p className="hidden text-[14px] tabular-nums sm:block">{l ? compact(l.videos) : ''}<span className="block text-[12px] text-[#6B6F76]">{l ? `${l.recentUploads} in 30 d` : ''}</span></p>
      <p className="hidden text-[14px] tabular-nums sm:block">{l ? compact(l.views) : ''}<span className="block text-[12px] text-[#6B6F76]">{change(row.change30.views)} 30 d</span></p>
      <div className="hidden sm:block"><Spark row={row} /></div>
      {canEdit && row.id ? <button type="button" aria-label={`Stop following ${row.title}`} onClick={() => onRemove(row)} className={ICON_BTN_SM}><X size={16} aria-hidden /></button> : <span />}
    </li>
  );
}

function AddForm({ view, onAdded }: { view: CompetitorsView; onAdded: () => void }) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const followed = view.channels.filter((c) => !c.own).length;
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!text.trim()) return;
    setBusy(true); setProblem('');
    const r = await addCompetitor(text.trim());
    setBusy(false);
    if (r.ok) { setText(''); onAdded(); } else setProblem(r.message);
  };
  if (!view.canEdit) return null;
  if (view.auth === 'none') return <p className="text-[14px] text-[#4A4E55]">Connect a YouTube channel in <Link href="/dashboard/settings?s=publishing" className={`underline ${FOCUS}`}>Settings</Link> to follow other channels.</p>;
  if (followed >= view.max) return <p className="text-[14px] text-[#4A4E55]">You follow {view.max} channels, the most there can be. Remove one to add another.</p>;
  return (
    <form onSubmit={(e) => { void submit(e); }} className="flex flex-wrap items-start gap-2">
      <label className="min-w-[240px] flex-1">
        <span className="sr-only">YouTube channel id, @handle or link</span>
        <input value={text} onChange={(e) => setText(e.target.value)} placeholder="UC... channel id, @handle or youtube.com link" className={INPUT} data-testid="competitor-input" maxLength={200} />
      </label>
      <button type="submit" disabled={busy || !text.trim()} className={BTN_PRIMARY} data-testid="competitor-add">{busy ? <Loader2 size={16} className="animate-spin" aria-hidden /> : <Plus size={16} aria-hidden />}Follow</button>
      {problem && <p role="alert" className="basis-full text-[14px] text-[#C42A14]">{problem}</p>}
    </form>
  );
}

export function CompetitorsPanel() {
  const [view, setView] = useState<CompetitorsView | null>(null);
  const [error, setError] = useState('');
  const load = useCallback(async () => {
    const r = await getCompetitors();
    if (r.ok) { setView(r.value); setError(''); } else setError(r.message);
  }, []);
  useEffect(() => { void load(); }, [load]);
  const remove = async (row: ChannelRow) => {
    if (!row.id) return;
    const r = await removeCompetitor(row.id);
    if (r.ok) void load(); else setError(r.message);
  };

  return (
    <section aria-label="Channels you follow" data-testid="competitors" className="space-y-4">
      <div>
        <h2 className="font-tape-display text-[24px] font-medium">Channels you follow</h2>
        <p className="mt-1 text-[14px] text-[#4A4E55]">Public YouTube numbers, read once a day, next to your own channels. Up to {view?.max ?? 10}.</p>
      </div>
      {error && <p role="alert" className="text-[14px] text-[#C42A14]">{error}</p>}
      {view && <AddForm view={view} onAdded={() => { void load(); }} />}
      {view && view.channels.length > 0 && (
        <div>
          <div className="hidden grid-cols-[minmax(0,1.4fr)_repeat(4,minmax(0,0.8fr))_104px_40px] gap-3 px-4 pb-2 text-[12px] font-medium text-[#6B6F76] sm:grid">
            <span>Channel</span><span>Subscribers</span><span>Avg views, last 10</span><span>Uploads</span><span>Total views</span><span>Subscribers</span><span />
          </div>
          <ul className={LIST_CARD} data-testid="competitor-list">
            {view.channels.map((c) => <Row key={c.id ?? `own-${c.channelId}`} row={c} canEdit={view.canEdit} onRemove={(r) => { void remove(r); }} />)}
          </ul>
        </div>
      )}
      {view && !view.channels.some((c) => !c.own) && <p data-testid="competitors-empty" className="rounded-[20px] bg-[#F6F7F8] p-6 text-[15px]">No channels followed yet. Add one to see how your numbers compare over time.</p>}
    </section>
  );
}
