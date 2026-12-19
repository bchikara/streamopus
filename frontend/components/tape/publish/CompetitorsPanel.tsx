'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { Loader2, Plus } from 'lucide-react';
import { BTN_PRIMARY, FOCUS, INPUT, LIST_CARD } from '../ui';
import { Segments } from '../Segments';
import { addCompetitor, getCompetitors, removeCompetitor, type ChannelRow, type CompetitorPlatform, type CompetitorsView } from '@/lib/social/audienceApi';
import { COLUMNS, CompetitorRow, GRID, gridStyle } from './CompetitorRow';

/**
 * Followed accounts next to your own (social-demographics-competitors).
 * Metricool / Sprout Social competitors pattern: one tab per network, your
 * own account pinned on top and marked, each row with that network's public
 * numbers, the 7- and 30-day change and a small follower line; add by
 * pasting a name or link, at most 10 per network. A network whose API does
 * not share other accounts (TikTok) keeps its tab and says so in place,
 * with no workaround offered: Cue never scrapes. Numbers are read once a
 * day; the first read after adding shows one point, never a made-up line.
 */

type Tab = CompetitorPlatform | 'tiktok';
const TABS: Array<{ id: Tab; label: string }> = [{ id: 'youtube', label: 'YouTube' }, { id: 'instagram', label: 'Instagram' }, { id: 'x', label: 'X' }, { id: 'tiktok', label: 'TikTok' }];

const COPY: Record<CompetitorPlatform, { intro: string; placeholder: string; label: string; connect: string }> = {
  youtube: { intro: 'Public YouTube numbers, read once a day, next to your own channels.', placeholder: 'UC... channel id, @handle or youtube.com link', label: 'YouTube channel id, @handle or link', connect: 'Connect a YouTube channel in Settings to follow other channels.' },
  instagram: { intro: 'Public numbers of Instagram Business and Creator accounts, read once a day, next to your own.', placeholder: '@username or instagram.com link', label: 'Instagram username or link', connect: 'Connect your Instagram Business or Creator account and allow results to follow other accounts.' },
  x: { intro: 'Public X numbers, read once a day, next to your own account.', placeholder: '@username or x.com link', label: 'X username or link', connect: 'Connect your X account in Settings to follow other accounts.' },
};

function AddForm({ platform, view, onAdded }: { platform: CompetitorPlatform; view: CompetitorsView; onAdded: () => void }) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const followed = view.channels.filter((c) => !c.own && c.platform === platform).length;
  const ready = view.platforms[platform]?.ready ?? (platform === 'youtube' && view.auth !== 'none');
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!text.trim()) return;
    setBusy(true); setProblem('');
    const r = await addCompetitor(text.trim(), platform);
    setBusy(false);
    if (r.ok) { setText(''); onAdded(); } else setProblem(r.message);
  };
  if (!view.canEdit) return null;
  if (!ready) {
    const href = platform === 'instagram' ? '/dashboard/publish?tab=results' : '/dashboard/settings?s=publishing';
    return <p className="text-[14px] text-[#4A4E55]" data-testid="competitor-connect">{COPY[platform].connect} <Link href={href} className={`underline ${FOCUS}`}>{platform === 'instagram' ? 'Go to Results' : 'Open Settings'}</Link></p>;
  }
  if (followed >= view.max) return <p className="text-[14px] text-[#4A4E55]">You follow {view.max} accounts here, the most there can be. Remove one to add another.</p>;
  return (
    <form onSubmit={(e) => { void submit(e); }} className="flex flex-wrap items-start gap-2">
      <label className="min-w-[240px] flex-1">
        <span className="sr-only">{COPY[platform].label}</span>
        <input value={text} onChange={(e) => setText(e.target.value)} placeholder={COPY[platform].placeholder} className={INPUT} data-testid="competitor-input" maxLength={200} />
      </label>
      <button type="submit" disabled={busy || !text.trim()} className={BTN_PRIMARY} data-testid="competitor-add">{busy ? <Loader2 size={16} className="animate-spin" aria-hidden /> : <Plus size={16} aria-hidden />}Follow</button>
      {problem && <p role="alert" className="basis-full text-[14px] text-[#C42A14]">{problem}</p>}
    </form>
  );
}

function Table({ platform, view, onRemove }: { platform: CompetitorPlatform; view: CompetitorsView; onRemove: (r: ChannelRow) => void }) {
  const rows = view.channels.filter((c) => c.platform === platform);
  return (
    <>
      {rows.length > 0 && (
        <div>
          <div style={gridStyle(platform)} className={`hidden gap-3 px-4 pb-2 text-[12px] font-medium text-[#6B6F76] sm:grid ${GRID}`}>
            <span>{platform === 'youtube' ? 'Channel' : 'Account'}</span>{COLUMNS[platform].map((c) => <span key={c.head}>{c.head}</span>)}<span>{platform === 'youtube' ? 'Subscribers' : 'Followers'}</span><span />
          </div>
          <ul className={LIST_CARD} data-testid="competitor-list">
            {rows.map((c) => <CompetitorRow key={c.id ?? `own-${c.channelId}`} row={c} canEdit={view.canEdit} onRemove={onRemove} />)}
          </ul>
        </div>
      )}
      {!rows.some((c) => !c.own) && <p data-testid="competitors-empty" className="rounded-[20px] bg-[#F6F7F8] p-6 text-[15px]">None followed here yet. Add one to see how your numbers compare over time.</p>}
    </>
  );
}

export function CompetitorsPanel() {
  const [view, setView] = useState<CompetitorsView | null>(null);
  const [tab, setTab] = useState<Tab>('youtube');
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
  const off = view && tab === 'tiktok' ? view.platforms.tiktok?.note || 'Not available on TikTok.' : '';
  const others = ['facebook', 'linkedin'].map((p) => view?.platforms[p]?.note).filter(Boolean).join(' ');

  return (
    <section aria-label="Accounts you follow" data-testid="competitors" className="space-y-4">
      <div>
        <h2 className="font-tape-display text-[24px] font-medium">Accounts you follow</h2>
        <p className="mt-1 text-[14px] text-[#4A4E55]">{tab === 'tiktok' ? 'Other accounts on TikTok.' : `${COPY[tab].intro} Up to ${view?.max ?? 10}.`}</p>
      </div>
      <Segments label="Platform" value={tab} options={TABS.map((t) => ({ id: t.id, label: t.label, testId: `competitor-tab-${t.id}` }))} onPick={setTab} testId="competitor-tabs" className="max-w-[420px]" />
      {error && <p role="alert" className="text-[14px] text-[#C42A14]">{error}</p>}
      {view && tab === 'tiktok' && <p data-testid="competitors-unavailable" className="rounded-[20px] bg-[#F6F7F8] p-6 text-[15px]">{off}</p>}
      {view && tab !== 'tiktok' && (
        <>
          <AddForm platform={tab} view={view} onAdded={() => { void load(); }} />
          <Table platform={tab} view={view} onRemove={(r) => { void remove(r); }} />
        </>
      )}
      {others && <p className="text-[12px] text-[#6B6F76]">{others}</p>}
    </section>
  );
}
