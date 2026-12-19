'use client';

import { useEffect } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { SEGMENT, SEGMENTED } from '../ui';
import { tapeFontVars } from '../fonts';
import { AppBar } from '../app/AppBar';
import { rovingKeyDown } from '@/lib/a11y/roving';
import { PUBLISH_TABS, publishTabOf, type PublishTab } from '@/lib/nav/oldRoutes';
import { PostsView } from './PostsView';
import { CommentsView } from '../engage/CommentsView';
import { ResultsView } from './ResultsView';
import { PerformanceView } from './PerformanceView';
import { LiveShowsView } from '../engagement/LiveShowsView';
import { AudienceView } from './AudienceView';

/**
 * Publish: where finished work goes out and what comes back, its own place
 * next to Today, Library and Setups (owner, 2026-12-01). Patterns:
 * - Buffer's Publish / Engage / Analyze: the three jobs after making something
 *   (plan posts, answer people, see how it did) are one area with three tabs,
 *   not tabs mixed into the media library.
 * - YouTube Studio: Content, Comments and Analytics are top-level, one tap from
 *   the bottom bar on a phone.
 * Library keeps the material (sessions, edits, assets, podcasts, meeting
 * notes). Posts holds the Publisher panel, the composer, posting times and
 * the calendar; Comments is the Engager's inbox; Results is post analytics.
 * The tab is in the address (?tab=comments) so links from emails and
 * notifications land on it; the old Library tabs and /dashboard/grow and
 * /dashboard/analytics redirect here (lib/nav/oldRoutes.ts).
 */

const LABEL: Record<PublishTab, string> = { posts: 'Posts', comments: 'Comments', results: 'Results', performance: 'Performance', live: 'Live shows', audience: 'Audience' };
const INTRO: Record<PublishTab, string> = {
  posts: 'Posts going to your connected platforms, when they go, and what went out.',
  comments: 'Comments on what you published, with replies drafted for you to send.',
  results: 'How your posts did on your connected platforms.',
  performance: 'Every post and clip across platforms: what each did, and what worked.',
  live: 'How each live show went: viewers, chat, polls and Q&A, alerts and tips.',
  audience: 'Who watches your channels, and how they compare with channels you follow.',
};

export function PublishPage() {
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const tab = publishTabOf(params.get('tab'));
  const pick = (t: PublishTab) => router.replace(t === 'posts' ? pathname : `${pathname}?tab=${t}`, { scroll: false });
  // #publisher (old /dashboard/grow links): scroll to the Publisher panel once Posts has drawn it.
  useEffect(() => {
    if (tab !== 'posts' || typeof window === 'undefined' || window.location.hash !== '#publisher') return undefined;
    const id = window.setTimeout(() => document.getElementById('publisher')?.scrollIntoView({ block: 'start' }), 300);
    return () => window.clearTimeout(id);
  }, [tab]);

  return (
    <div className={`${tapeFontVars} min-h-screen bg-white font-tape text-black antialiased`}>
      <AppBar current="publish" />
      <main className="mx-auto max-w-[1240px] px-5 pb-20 pt-8 sm:px-8 sm:pt-12">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <h1 className="font-tape-display text-[clamp(2.2rem,4.4vw,3.6rem)] font-medium leading-[1] tracking-[-0.03em]">Publish</h1>
            <p className="mt-2 text-[16px] text-[#4A4E55]">{INTRO[tab]}</p>
          </div>
          <div role="radiogroup" aria-label="Show in Publish" onKeyDown={(e) => rovingKeyDown(e, '[role="radio"]', { activate: true, orientation: 'both' })} className={`max-w-full shrink-0 overflow-x-auto ${SEGMENTED}`}>
            {PUBLISH_TABS.map((t) => (
              <button key={t} type="button" role="radio" aria-checked={tab === t} data-testid={`publish-tab-${t}`} onClick={() => pick(t)} className={`shrink-0 ${SEGMENT}`}>{LABEL[t]}</button>
            ))}
          </div>
        </div>
        {tab === 'comments' ? <CommentsView /> : tab === 'results' ? <ResultsView /> : tab === 'performance' ? <PerformanceView /> : tab === 'live' ? <LiveShowsView /> : tab === 'audience' ? <AudienceView /> : <PostsView />}
      </main>
    </div>
  );
}
