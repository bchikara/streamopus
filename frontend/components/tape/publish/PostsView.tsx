'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { CalendarClock, Droplets, Plus } from 'lucide-react';
import { BTN_PRIMARY, BTN_SECONDARY, SEGMENT, SEGMENTED } from '../ui';
import { byDay } from '@/lib/social/postStatus';
import { usePosts, usePublishing, useSchedule } from '@/lib/social/usePublishing';
import type { Post } from '@/lib/social/socialApi';
import { formatInZone } from '@/lib/social/zoned';
import { LoadFailed } from '../states/LoadFailed';
import { RowsSkeleton } from '../states/Skeleton';
import { asLoadError } from '@/lib/net/loadError';
import { PostRow } from './PostRow';
import { CalendarView } from './CalendarView';
import { NewPostDialog } from './NewPostDialog';
import { PostingTimes } from './PostingTimes';
import { PublisherPanel } from './PublisherPanel';
import { DripDialog } from './DripDialog';
import { DripsPanel } from './DripsPanel';
import { PlatformChips } from './PlatformChips';
import { ConnectPrompt } from '../states/Availability';
import { comingSoonLine } from '@/lib/availability';
import { toolHref } from '@/lib/tools/registry';
import { useHealth } from '@/lib/social/health';
import type { AccountHealth } from '@/lib/social/healthWords';
import { usePublishLinks } from '@/lib/social/usePublishLinks';
import { AccountHealthBanner, ReconnectedNote } from './AccountHealthBanner';

/**
 * Publish > Posts, the planner: every scheduled and published post of this
 * workspace as a list by day (Buffer's queue, Later's list view: reads on a
 * phone) or a month calendar (Later, Hootsuite, Metricool), each post with
 * its live status and Edit / Cancel / Try again in place. "New post" starts
 * the composer from any finished export or clip; "Posting times" sets the
 * queue (Buffer's posting schedule). Coming up first, then what went out.
 * The Publisher worker (PublisherPanel) sits above: its drafts wait for
 * approval there and land in this list once approved.
 * Accounts that lost access or whose sign-in ends soon sit on top, one calm
 * row each (AccountHealthBanner, Buffer's paused-queue banner); links from
 * notifications land on the post or account they name (usePublishLinks).
 */

type View = 'list' | 'month';

function Toolbar({ view, setView, onNew, onDrip, onTimes, next, ready }: { view: View; setView: (v: View) => void; onNew: () => void; onDrip: () => void; onTimes: () => void; next: string; ready: boolean }) {
  return (
    <div className="mt-8 flex flex-wrap items-center gap-3">
      <button type="button" onClick={onNew} className={BTN_PRIMARY} data-testid="posts-new"><Plus size={16} aria-hidden /> New post</button>
      <button type="button" onClick={onDrip} className={BTN_SECONDARY} data-testid="posts-drip"><Droplets size={14} aria-hidden /> Drip clips</button>
      <button type="button" onClick={onTimes} disabled={!ready} className={BTN_SECONDARY} data-testid="posts-times"><CalendarClock size={14} aria-hidden /> Posting times</button>
      {next && <span className="text-[14px] text-[#4A4E55]">{next}</span>}
      <div role="radiogroup" aria-label="View" className={`ml-auto inline-flex ${SEGMENTED}`}>
        <button type="button" role="radio" aria-checked={view === 'list'} onClick={() => setView('list')} className={SEGMENT}>List</button>
        <button type="button" role="radio" aria-checked={view === 'month'} onClick={() => setView('month')} className={SEGMENT} data-testid="posts-month">Month</button>
      </div>
    </div>
  );
}

export function PostsView() {
  const [view, setView] = useState<View>('list');
  const [composing, setComposing] = useState(false);
  const [times, setTimes] = useState(false);
  const [dripping, setDripping] = useState(false);
  const [drips, setDrips] = useState(0);
  const { schedule, setSchedule } = useSchedule();
  const next = schedule?.next && schedule.timeZone ? `Next free posting time: ${formatInZone(new Date(schedule.next).getTime(), schedule.timeZone)}` : '';
  const health = useHealth();
  // One account of that platform: its name; several or none: the platform's name.
  const nameOf = (p: string | null) => { const same = (health.accounts ?? []).filter((a) => a.platform === p); return same.length === 1 ? same[0].name : undefined; };
  const links = usePublishLinks(nameOf);
  const { reload: reloadHealth } = health;
  // The server releases held posts right after a reconnect: look again once it has.
  useEffect(() => {
    if (!links.resolved?.ok) return undefined;
    const id = window.setTimeout(() => { void reloadHealth(); }, 5000);
    return () => window.clearTimeout(id);
  }, [links.resolved, reloadHealth]);
  return (
    <div className="max-w-[1000px]">
      {links.resolved && <div className="mb-6"><ReconnectedNote ok={links.resolved.ok} text={links.resolved.text} /></div>}
      <AccountHealthBanner accounts={health.accounts} highlightId={links.account} />
      <PublisherPanel />
      <Toolbar view={view} setView={setView} onNew={() => setComposing(true)} onDrip={() => setDripping(true)} onTimes={() => setTimes(true)} next={next} ready={schedule !== null} />
      <DripsPanel version={drips} />
      {view === 'month' ? <CalendarView /> : <PostsList highlight={links.post} health={health.accounts} onChange={() => { void reloadHealth(); }} />}
      {composing && <NewPostDialog open={composing} onClose={() => setComposing(false)} />}
      {dripping && <DripDialog open={dripping} onClose={() => setDripping(false)} onDone={() => setDrips((n) => n + 1)} />}
      {times && <PostingTimes schedule={schedule} open={times} onClose={() => setTimes(false)} onSaved={setSchedule} />}
    </div>
  );
}

function PostsList({ highlight, health, onChange }: { highlight: string | null; health: AccountHealth[] | null; onChange: () => void }) {
  const { posts, error, reload: reloadPosts } = usePosts();
  const reload = async () => { await reloadPosts(); onChange(); };
  const { platforms, accounts, available, loaded } = usePublishing();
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
      <div data-testid="posts-empty" className="mt-10 max-w-[620px] space-y-4 rounded-[20px] bg-[#F6F7F8] p-6 text-[15px]">
        {none
          ? <p>{comingSoonLine('Publishing', 'Exports and clips can still be downloaded and posted by hand.')}</p>
          : accounts.length
            ? (
              // One action plus an example (NN/g empty states): clips first, then the post.
              <div data-testid="posts-empty-action" className="space-y-3">
                <p>Nothing posted yet. Make clips from a recording, then send one now, at a time, or into the queue.</p>
                <p className="text-[14px] text-[#4A4E55]">For example: a 30 second vertical clip of your best answer, on TikTok and YouTube Shorts on Tuesday at 9:00.</p>
                <Link href={toolHref('clips')} className={BTN_PRIMARY}>Make clips</Link>
              </div>
            )
            : <ConnectPrompt message="Connect an account on a platform marked Connect, then press New post." label="Connect an account" href="/dashboard/settings?s=publishing" />}
        <PlatformChips available={available} accounts={accounts} health={health} />
      </div>
    );
  }
  return (
    <div className="mt-10 max-w-[860px] space-y-10">
      <PlatformChips available={available} accounts={accounts} health={health} onlyReconnect testId="posts-platform-chips" />
      {ahead.length > 0 && <Days title="Coming up" days={ahead} reload={reload} highlight={highlight} />}
      {past.length > 0 && <Days title="Sent" days={past} reload={reload} highlight={highlight} />}
    </div>
  );
}

function Days({ title, days, reload, highlight }: { title: string; days: Array<{ label: string; posts: Post[] }>; reload: () => Promise<void>; highlight: string | null }) {
  return (
    <section aria-label={title}>
      <h2 className="font-tape-display text-[24px] font-medium">{title}</h2>
      {days.map((d) => (
        <div key={d.label} className="mt-4">
          <h3 className="text-[14px] font-semibold text-[#4A4E55]">{d.label}</h3>
          <ul className="divide-y divide-[#E3E5E8]">{d.posts.map((p) => <PostRow key={p.id} post={p} highlighted={p.id === highlight} onChange={() => { void reload(); }} />)}</ul>
        </div>
      ))}
    </section>
  );
}
