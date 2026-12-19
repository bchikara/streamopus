'use client';

import { useState } from 'react';
import { ExternalLink } from 'lucide-react';
import { Modal } from '@/components/cue/Modal';
import { FOCUS, SEGMENT, SEGMENTED } from '../ui';
import { useApiData } from '@/lib/net/useApiData';
import { loadPostDetail, type MetricKey, type PostDetail } from '@/lib/social/insightsApi';
import { METRIC_LABEL, TILE_ORDER, metricValue, notGivenLine, readAgo, stateLine, compact } from '@/lib/social/insightsFormat';
import { PLATFORM_NAME } from '@/lib/social/socialApi';
import { LoadFailed } from '../states/LoadFailed';
import { RowsSkeleton } from '../states/Skeleton';
import { LineChart } from './ResultsCharts';

/**
 * One post's results, in a dialog over the list (YouTube Studio's per-video
 * analytics, kept to the essentials): lifetime numbers as tiles, then one
 * chart whose metric you pick, as running total or per day. When the next
 * reading is due is said plainly, and why results are not read when they
 * are not (a draft, a reconnect).
 */

const CHARTABLE: MetricKey[] = ['views', 'impressions', 'reach', 'likes', 'comments', 'shares', 'saves', 'clicks', 'watchMinutes', 'subscribersGained'];

export function PostResults({ postId, onClose }: { postId: string; onClose: () => void }) {
  const q = useApiData<PostDetail>(`insights:post:${postId}`, () => loadPostDetail(postId));
  const title = q.data?.post.title || 'Post results';
  return (
    <Modal open onClose={onClose} title={title} maxWidth="max-w-3xl">
      {q.error && !q.data ? <LoadFailed error={q.error} what="this post’s results" onRetry={q.retry} />
        : !q.data ? <RowsSkeleton label="Loading results" rows={3} />
          : <Detail d={q.data} />}
    </Modal>
  );
}

function Detail({ d }: { d: PostDetail }) {
  const [metric, setMetric] = useState<MetricKey>('views');
  const [mode, setMode] = useState<'total' | 'gain'>('total');
  const name = PLATFORM_NAME[d.post.platform];
  const options = CHARTABLE.filter((k) => d.metrics[k] === 'available' && d.trend.some((t) => t.total[k] !== undefined));
  const pick = options.includes(metric) ? metric : options[0];
  const now = Date.now();
  return (
    <div className="space-y-5">
      <p className="text-[14px] text-[#4A4E55]">
        {name} · {d.post.accountName} · {d.post.kind === 'clip' ? `clip${d.post.clipScore !== undefined ? `, moment score ${d.post.clipScore}` : ''}` : 'video'} · posted {new Date(d.post.publishedAt).toLocaleDateString()}
        {d.post.url && <> · <a href={d.post.url} target="_blank" rel="noreferrer" className={`inline-flex items-center gap-1 font-medium underline ${FOCUS}`}>Open on {name} <ExternalLink size={12} aria-hidden /></a></>}
      </p>
      <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {TILE_ORDER.filter((k) => d.metrics[k] !== 'not-given').map((k) => {
          const v = d.post.latest[k];
          const ok = d.metrics[k] === 'available' && v !== undefined;
          return (
            <div key={k} className="rounded-[14px] bg-[#F6F7F8] px-3 py-2.5">
              <dt className="text-[13px] text-[#4A4E55]">{METRIC_LABEL[k]}</dt>
              <dd className={ok ? 'font-tape-display text-[24px] font-medium leading-tight' : 'mt-1 text-[13px] text-[#6B6F76]'}>{ok ? metricValue(k, v) : stateLine(d.metrics[k], name)}</dd>
            </div>
          );
        })}
      </dl>
      <p className="text-[13px] text-[#4A4E55]">
        {readAgo(d.post.lastReadAt, now)}{d.post.nextReadAt ? ` · next reading ${new Date(d.post.nextReadAt).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}` : ''}
        {d.post.note ? ` · ${d.post.note}` : ''}
        {notGivenLine(name, d.metrics) ? ` · ${notGivenLine(name, d.metrics)}` : ''}
      </p>
      {pick && d.trend.length > 1 ? (
        <div className="rounded-[20px] border-[1.5px] border-black bg-white p-4">
          <div className="flex flex-wrap items-center gap-2">
            <div role="radiogroup" aria-label="Metric" className={`max-w-full overflow-x-auto ${SEGMENTED}`}>
              {options.map((k) => <button key={k} type="button" role="radio" aria-checked={pick === k} onClick={() => setMetric(k)} className={`shrink-0 ${SEGMENT}`}>{METRIC_LABEL[k]}</button>)}
            </div>
            <div role="radiogroup" aria-label="Show" className={SEGMENTED}>
              <button type="button" role="radio" aria-checked={mode === 'total'} onClick={() => setMode('total')} className={SEGMENT}>Total</button>
              <button type="button" role="radio" aria-checked={mode === 'gain'} onClick={() => setMode('gain')} className={SEGMENT}>Per day</button>
            </div>
          </div>
          <div className="mt-3">
            <LineChart label={`${METRIC_LABEL[pick]} ${mode === 'total' ? 'total' : 'per day'} over time`} format={(n) => (pick === 'watchMinutes' ? metricValue('watchMinutes', n) : compact(n))}
              series={[{ id: d.post.platform, label: METRIC_LABEL[pick], points: d.trend.map((t) => ({ x: t.day, y: (mode === 'total' ? t.total[pick] : t.gain[pick]) ?? null })) }]} />
          </div>
        </div>
      ) : <p className="text-[15px] text-[#4A4E55]">The trend appears after a second day of readings.</p>}
    </div>
  );
}
