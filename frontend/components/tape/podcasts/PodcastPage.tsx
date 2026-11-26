'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { ArrowLeft, Check, Copy, Plus } from 'lucide-react';
import { tapeFontVars } from '../fonts';
import { AppBar } from '../app/AppBar';
import { BTN_PRIMARY, BTN_SECONDARY, CARD, LIST_CARD } from '../ui';
import { EmptyState } from '../states/EmptyState';
import { RowsSkeleton } from '../states/Skeleton';
import { PodcastCover } from './PodcastsView';
import { PodcastDetails } from './PodcastDetails';
import { EpisodeList } from './EpisodeList';
import { EpisodeDialog } from './EpisodeDialog';
import { DownloadsStrip } from './DownloadsStrip';
import { podcastApi, type Episode, type PodcastPageData } from '@/lib/podcast/api';

/**
 * One hosted podcast. Pattern from Transistor and Buzzsprout: the feed link
 * sits in the header with a one-click copy (it is what every directory asks
 * for), what Apple still needs is a short inline list (never a blocking
 * wizard), episodes carry their own state chip (Draft, Scheduled, Live,
 * Preparing, Failed) and download count in the row (Linear-style inline
 * status), and the 30-day downloads strip is small and below, not a dashboard.
 * Directory submission itself is out of scope: short steps instead.
 */

const POLL_MS = 4000;

function CopyFeed({ url }: { url: string }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try { await navigator.clipboard.writeText(url); setCopied(true); window.setTimeout(() => setCopied(false), 2000); } catch { setCopied(false); }
  };
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-2">
      <button type="button" onClick={() => void copy()} className={BTN_PRIMARY} data-testid="podcast-copy-feed">
        {copied ? <Check size={16} aria-hidden /> : <Copy size={16} aria-hidden />} {copied ? 'Copied' : 'Copy RSS feed link'}
      </button>
      <code className="min-w-0 max-w-full truncate rounded-full bg-[#F6F7F8] px-3 py-1.5 text-[13px] text-[#4A4E55]" data-testid="podcast-feed-url">{url}</code>
      <span role="status" className="sr-only">{copied ? 'Feed link copied' : ''}</span>
    </div>
  );
}

function Readiness({ missing }: { missing: PodcastPageData['podcast']['missing'] }) {
  if (missing.length === 0) return <p className="text-[15px] text-[#4A4E55]"><Check size={15} className="mr-1 inline text-black" aria-hidden />Ready to submit to Apple Podcasts and Spotify.</p>;
  return (
    <div>
      <p className="text-[15px] font-medium">Before you submit the feed</p>
      <ul className="mt-1 list-disc space-y-0.5 pl-5 text-[15px] text-[#4A4E55]">{missing.map((m) => <li key={m.field}>{m.message}</li>)}</ul>
    </div>
  );
}

function Distribution() {
  return (
    <section aria-labelledby="podcast-dist" className={`${CARD} p-5`}>
      <h2 id="podcast-dist" className="font-tape-display text-[22px] font-medium">Get it into podcast apps</h2>
      <ol className="mt-2 list-decimal space-y-1.5 pl-5 text-[15px] text-[#4A4E55]">
        <li>Copy the RSS feed link above.</li>
        <li>Apple Podcasts: sign in to Apple Podcasts Connect, choose New Show, then Add a show with an RSS feed, and paste the link. Apple emails a code to the owner email.</li>
        <li>Spotify: in Spotify for Creators choose Find an existing show, paste the link, and enter the code Spotify sends to the owner email.</li>
        <li>Other apps (Pocket Casts, Overcast, Podcast Index) find the feed once it is on Apple, or take the same link directly.</li>
      </ol>
      <p className="mt-2 text-[14px] text-[#4A4E55]">Keep the link the same forever: apps follow it to get new episodes.</p>
    </section>
  );
}

function usePodcast(id: string) {
  const [data, setData] = useState<PodcastPageData | null>(null);
  const [error, setError] = useState('');
  const load = useCallback(async () => {
    const r = await podcastApi.get(id);
    if (r.ok) { setData(r.body); setError(''); } else setError(r.message);
  }, [id]);
  useEffect(() => { void load(); }, [load]);
  const preparing = Boolean(data?.episodes.some((e) => e.media.state === 'preparing'));
  useEffect(() => {
    if (!preparing) return;
    const t = window.setInterval(() => void load(), POLL_MS);
    return () => window.clearInterval(t);
  }, [preparing, load]);
  return { data, error, load };
}

export function PodcastPage({ id }: { id: string }) {
  const { data, error, load } = usePodcast(id);
  const [editing, setEditing] = useState<Episode | 'new' | null>(null);
  const shell = (body: React.ReactNode) => (
    <div className={`${tapeFontVars} min-h-screen bg-white font-tape text-black antialiased`}>
      <AppBar current="library" />
      <main className="mx-auto max-w-[1080px] px-5 pb-20 pt-8 sm:px-8 sm:pt-10">
        <Link href="/dashboard/library?tab=podcasts" className="inline-flex items-center gap-1.5 text-[15px] text-[#4A4E55] hover:text-black"><ArrowLeft size={15} aria-hidden /> Podcasts</Link>
        {body}
      </main>
    </div>
  );
  if (!data) {
    return shell(error
      ? <div className="mt-10"><EmptyState title="This podcast could not be loaded." body={error} action={<button type="button" onClick={() => void load()} className={BTN_SECONDARY}>Try again</button>} /></div>
      : <div className="mt-10"><RowsSkeleton label="Loading the podcast" rows={4} /></div>);
  }
  const { podcast, episodes, stats } = data;
  return shell(
    <>
      <header className="mt-6 flex flex-col gap-5 sm:flex-row sm:items-start">
        <PodcastCover url={podcast.coverUrl} className="h-32 w-32 shrink-0 sm:h-40 sm:w-40" />
        <div className="min-w-0 flex-1 space-y-3">
          <div>
            <h1 className="font-tape-display text-[clamp(2rem,4vw,3rem)] font-medium leading-[1.05] tracking-[-0.02em]">{podcast.title}</h1>
            {podcast.author && <p className="mt-1 text-[16px] text-[#4A4E55]">{podcast.author}</p>}
          </div>
          <CopyFeed url={podcast.feedUrl} />
          <Readiness missing={podcast.missing} />
        </div>
      </header>

      <section aria-labelledby="podcast-episodes" className="mt-10">
        <div className="flex items-center justify-between gap-3">
          <h2 id="podcast-episodes" className="font-tape-display text-[26px] font-medium">Episodes</h2>
          <button type="button" onClick={() => setEditing('new')} className={BTN_SECONDARY}><Plus size={15} aria-hidden /> New episode</button>
        </div>
        {episodes.length === 0
          ? <div className={`mt-3 ${LIST_CARD} p-6`}><EmptyState title="No episodes yet." body="Export an edit as Podcast (MP3), then publish it here. A take works too." action={<button type="button" onClick={() => setEditing('new')} className={BTN_PRIMARY}>New episode</button>} /></div>
          : <EpisodeList podcastId={podcast.id} episodes={episodes} onEdit={setEditing} onChanged={() => void load()} />}
      </section>

      <section aria-labelledby="podcast-downloads" className="mt-10">
        <h2 id="podcast-downloads" className="font-tape-display text-[26px] font-medium">Downloads</h2>
        <DownloadsStrip total={stats.total} days={stats.days} />
      </section>

      <div className="mt-10 grid gap-6 lg:grid-cols-[minmax(0,1fr)_360px]">
        <PodcastDetails podcast={podcast} onSaved={() => void load()} />
        <Distribution />
      </div>

      {editing && <EpisodeDialog podcastId={podcast.id} episode={editing === 'new' ? null : editing} nextNumber={episodes.reduce((n, e) => Math.max(n, e.episode ?? 0), 0) + 1} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); void load(); }} />}
    </>,
  );
}
