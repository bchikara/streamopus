'use client';

import Link from 'next/link';
import { FOCUS } from '../ui';
import { byDay } from '@/lib/social/postStatus';
import { usePosts, usePublishing } from '@/lib/social/usePublishing';
import type { Post } from '@/lib/social/socialApi';
import { LoadFailed } from '../states/LoadFailed';
import { RowsSkeleton } from '../states/Skeleton';
import { asLoadError } from '@/lib/net/loadError';
import { PostRow } from './PostRow';

/**
 * Library > Posts: every scheduled and published post of this workspace as a
 * list by day (Buffer's queue, Later's list view: a calendar as a list reads
 * on a phone and needs no grid), each with its live status. Coming up first,
 * then what went out, newest first.
 */

export function PostsView() {
  const { posts, error, reload } = usePosts();
  const { platforms, accounts, loaded } = usePublishing();
  const now = Date.now();
  const list = posts ?? [];
  const coming = list.filter((p) => (p.status === 'scheduled' || p.status === 'waiting') && p.scheduledAt && new Date(p.scheduledAt).getTime() > now);
  const ahead = byDay(coming, now).reverse().map((d) => ({ ...d, posts: [...d.posts].reverse() }));
  const past = byDay(list.filter((p) => !coming.includes(p)), now);

  if (error && !posts) return <div className="mt-10"><LoadFailed error={asLoadError(error)} what="your posts" onRetry={() => { void reload(); }} /></div>;
  if (!posts || !loaded) return <div className="mt-10"><RowsSkeleton label="Loading posts" rows={4} /></div>;
  const none = !platforms || !Object.values(platforms).some((p) => p.setUp);
  if (!posts.length) {
    return (
      <div data-testid="posts-empty" className="mt-10 max-w-[620px] rounded-[20px] bg-[#F6F7F8] p-6 text-[15px]">
        {none
          ? <p>Publishing to YouTube, TikTok, Instagram, Facebook, LinkedIn and X is not set up on this server yet. Exports and clips can still be downloaded and posted by hand.</p>
          : accounts.length
            ? <p>Nothing posted yet. Press Publish on a finished export or clip to send it to YouTube, TikTok, Instagram, Facebook, LinkedIn or X, now or later.</p>
            : <p>Connect a YouTube channel, TikTok, Instagram, Facebook Page, LinkedIn or X account in <Link href="/dashboard/settings?s=connected" className={`font-medium underline ${FOCUS}`}>Settings &gt; Connected accounts</Link>, then press Publish on a finished export or clip.</p>}
      </div>
    );
  }
  return (
    <div className="mt-10 max-w-[860px] space-y-10">
      {ahead.length > 0 && <Days title="Coming up" days={ahead} reload={reload} />}
      {past.length > 0 && <Days title="Sent" days={past} reload={reload} />}
    </div>
  );
}

function Days({ title, days, reload }: { title: string; days: Array<{ label: string; posts: Post[] }>; reload: () => Promise<void> }) {
  return (
    <section aria-label={title}>
      <h2 className="font-tape-display text-[24px] font-medium">{title}</h2>
      {days.map((d) => (
        <div key={d.label} className="mt-4">
          <h3 className="text-[14px] font-semibold text-[#4A4E55]">{d.label}</h3>
          <ul className="divide-y divide-[#E3E5E8]">{d.posts.map((p) => <PostRow key={p.id} post={p} onChange={() => { void reload(); }} />)}</ul>
        </div>
      ))}
    </section>
  );
}
