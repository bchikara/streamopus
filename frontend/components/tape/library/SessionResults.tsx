'use client';

import { useState } from 'react';
import Link from 'next/link';
import { FOCUS, LIST_CARD } from '../ui';
import { useApiData } from '@/lib/net/useApiData';
import { loadRecordingRollup, type RecordingRollup } from '@/lib/social/insightsApi';
import { METRIC_LABEL, headlineKey, metricValue, rollupSentence, type MetricKey } from '@/lib/social/insightsFormat';
import { LoadFailed } from '../states/LoadFailed';
import { RowsSkeleton } from '../states/Skeleton';
import { PlatformMark } from '../publish/PlatformMark';
import { PostResults } from '../publish/PostResults';
import { PLATFORM_NAME } from '@/lib/social/socialApi';

/**
 * Results of everything posted from one take, on the session page
 * (docs/APP_STRUCTURE_RESEARCH.md: analytics is a recap on each session, not
 * a page of its own). One sentence first ("6 clips earned 12K YouTube
 * views"), then lifetime totals per platform and the posts, each opening its
 * trend. Totals are per platform, never added across them.
 */

const NAME = PLATFORM_NAME;
const SHOWN: MetricKey[] = ['views', 'impressions', 'reach', 'likes', 'comments', 'shares', 'saves', 'clicks', 'watchMinutes', 'subscribersGained'];

export function SessionResults({ takeId }: { takeId: string }) {
  const q = useApiData<RecordingRollup>(`insights:rec:${takeId}`, () => loadRecordingRollup(takeId));
  const [open, setOpen] = useState<string | null>(null);
  if (q.error && !q.data) return <LoadFailed error={q.error} what="this recording’s results" onRetry={q.retry} />;
  if (!q.data) return <RowsSkeleton label="Loading results" rows={2} />;
  const r = q.data;
  const sentence = rollupSentence(r.byPlatform.map((b) => ({ platformName: NAME[b.platform], posts: b.posts, clips: b.clips, views: b.totals.views })));
  return (
    <div className="max-w-[860px] space-y-6" data-testid="session-results">
      <p className="font-tape-display text-[22px] font-medium">{sentence}</p>
      {!r.posts.length && <p className="text-[15px] text-[#4A4E55]">Publish an export or a clip from Moments; its views appear here and in <Link href="/dashboard/library?tab=results" className={`underline ${FOCUS}`}>Library &gt; Results</Link>.</p>}
      {r.byPlatform.map((b) => (
        <section key={b.platform} aria-label={`${NAME[b.platform]} totals`} className="rounded-[20px] bg-[#F6F7F8] p-4">
          <h3 className="flex items-center gap-2 font-semibold"><PlatformMark platform={b.platform} size={26} />{NAME[b.platform]} · {b.posts} post{b.posts === 1 ? '' : 's'}, lifetime</h3>
          <dl className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-3">
            {SHOWN.filter((k) => b.totals[k] !== undefined).map((k) => (
              <div key={k} className="rounded-[12px] bg-white px-3 py-2"><dt className="text-[13px] text-[#4A4E55]">{METRIC_LABEL[k]}</dt><dd className="text-[20px] font-semibold">{metricValue(k, b.totals[k])}</dd></div>
            ))}
          </dl>
        </section>
      ))}
      {r.posts.length > 0 && (
        <ul className={LIST_CARD}>
          {r.posts.map((p) => (
            <li key={p.id}>
              <button type="button" onClick={() => setOpen(p.id)} className={`flex w-full items-center gap-3 px-4 py-3 text-left hover:bg-[#F6F7F8] ${FOCUS}`}>
                <PlatformMark platform={p.platform} size={28} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium">{p.title || p.sourceName}</span>
                  <span className="block text-[13px] text-[#6B6F76]">{p.kind === 'clip' ? `Clip${p.clipScore !== undefined ? ` · score ${p.clipScore}` : ''}` : 'Video'}{p.note ? ` · ${p.note}` : ''}</span>
                </span>
                <span className="shrink-0 text-right"><span className="block font-semibold">{metricValue(headlineKey(p.latest), p.latest[headlineKey(p.latest)])}</span><span className="block text-[12px] text-[#6B6F76]">{NAME[p.platform]} {headlineKey(p.latest)}</span></span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {open && <PostResults postId={open} onClose={() => setOpen(null)} />}
    </div>
  );
}
