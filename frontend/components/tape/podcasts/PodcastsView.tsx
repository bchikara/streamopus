'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Plus, Podcast as PodcastIcon } from 'lucide-react';
import { BTN_PRIMARY, BTN_SECONDARY, CARD_NEW, FOCUS, INPUT } from '../ui';
import { EmptyState } from '../states/EmptyState';
import { RowsSkeleton } from '../states/Skeleton';
import { LoadFailed } from '../states/LoadFailed';
import { failureOfStatus, type LoadError } from '@/lib/net/loadError';
import { podcastApi, type PodcastListItem } from '@/lib/podcast/api';

/**
 * The Library's Podcasts tab: one card per hosted podcast (cover, episodes,
 * downloads) and New podcast. Transistor and Buzzsprout open on the same
 * list of shows; a new show needs only a name to start (the rest is filled
 * on its page, where a short list says what Apple still needs), so creating
 * one never becomes a long form before anything exists.
 */

function Cover({ url, className }: { url?: string; className: string }) {
  return url
    // eslint-disable-next-line @next/next/no-img-element -- served by the API with its own cache headers; next/image would need the API host configured
    ? <img src={url} alt="" className={`rounded-[12px] object-cover ${className}`} />
    : <span className={`grid place-items-center rounded-[12px] bg-[#2B2E33] text-[#C7F000] ${className}`}><PodcastIcon size={28} aria-hidden /></span>;
}

function NewPodcast({ onCancel }: { onCancel: () => void }) {
  const router = useRouter();
  const [title, setTitle] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const create = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    const r = await podcastApi.create({ title: title.trim() });
    setBusy(false);
    if (r.ok) router.push(`/dashboard/library/podcasts/${r.body.podcast.id}`);
    else setError(r.message);
  };
  return (
    <form onSubmit={create} className="rounded-[20px] border-[1.5px] border-black bg-white p-4" aria-label="New podcast">
      <label className="block text-[14px] font-medium" htmlFor="new-podcast-title">Podcast name</label>
      <input id="new-podcast-title" autoFocus value={title} onChange={(e) => setTitle(e.target.value)} maxLength={255} className={`mt-1.5 ${INPUT}`} placeholder="The name listeners will see" />
      {error && <p role="alert" className="mt-2 text-[14px] text-[#C42A14]">{error}</p>}
      <div className="mt-3 flex justify-end gap-2">
        <button type="button" onClick={onCancel} className={BTN_SECONDARY}>Cancel</button>
        <button type="submit" disabled={busy || !title.trim()} className={BTN_PRIMARY}>{busy ? 'Creating' : 'Create podcast'}</button>
      </div>
    </form>
  );
}

export function PodcastsView() {
  const [items, setItems] = useState<PodcastListItem[] | null>(null);
  const [error, setError] = useState<LoadError | null>(null);
  const [adding, setAdding] = useState(false);
  const load = useCallback(async () => {
    const r = await podcastApi.list();
    if (r.ok) { setItems(r.body.podcasts); setError(null); } else setError(failureOfStatus(r.status, r.message));
  }, []);
  useEffect(() => { void load(); }, [load]);

  if (error && !items) {
    return <LoadFailed className="mt-10" error={error} what="your podcasts" onRetry={() => void load()} />;
  }
  if (!items) return <div className="mt-10"><RowsSkeleton label="Loading your podcasts" rows={3} /></div>;
  return (
    <section aria-label="Podcasts" className="mt-10">
      {items.length === 0 && !adding && (
        <EmptyState title="Host your podcast here." body="Publish episodes from your exports to an RSS feed that Apple Podcasts, Spotify and every podcast app can follow." action={<button type="button" onClick={() => setAdding(true)} className={BTN_PRIMARY}><Plus size={16} aria-hidden /> New podcast</button>} />
      )}
      {adding && <div className="mb-6 max-w-[520px]"><NewPodcast onCancel={() => setAdding(false)} /></div>}
      {items.length > 0 && (
        <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {items.map((p) => (
            <li key={p.id}>
              <Link href={`/dashboard/library/podcasts/${p.id}`} className={`flex items-center gap-4 rounded-[20px] bg-[#F6F7F8] p-3 hover:bg-[#EEF0F2] ${FOCUS}`}>
                <Cover url={p.coverUrl} className="h-20 w-20 shrink-0" />
                <span className="min-w-0">
                  <span className="block truncate text-[17px] font-medium">{p.title}</span>
                  <span className="block truncate text-[14px] text-[#4A4E55]">{p.episodes} episode{p.episodes === 1 ? '' : 's'} · {p.downloads} download{p.downloads === 1 ? '' : 's'}</span>
                </span>
              </Link>
            </li>
          ))}
          {!adding && (
            <li>
              <button type="button" onClick={() => setAdding(true)} className={`flex h-full min-h-[104px] w-full items-center justify-center gap-2 text-[15px] font-medium ${CARD_NEW}`}><Plus size={16} aria-hidden /> New podcast</button>
            </li>
          )}
        </ul>
      )}
    </section>
  );
}

export { Cover as PodcastCover };
