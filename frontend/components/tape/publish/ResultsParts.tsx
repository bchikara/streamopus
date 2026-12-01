'use client';

import { useState } from 'react';
import { FOCUS, LIST_CARD } from '../ui';
import { PlatformMark } from './PlatformMark';
import { METRIC_LABEL, TILE_ORDER, allowLine, headlineKey, metricValue, notGivenLine, stateLine, type MetricKey } from '@/lib/social/insightsFormat';
import type { PlatformInfo, PlatformTotals, TopPost } from '@/lib/social/insightsApi';
import { PLATFORM_NAME, startConnect, type SocialPlatform } from '@/lib/social/socialApi';
import { SERIES_COLOR } from './ResultsCharts';

/**
 * Pieces of Library > Results. Buffer and Metricool keep each network in its
 * own block because their numbers mean different things; a metric the
 * network does not give is said in words, never shown as 0 (one line per
 * network listing them, so six networks do not fill the page with "does not
 * give" tiles; Metricool's per-network metric sets). Top posts are
 * a plain list with a thin bar behind the number (Plausible's top pages).
 */

/** One platform's numbers for the range, as stat tiles. */
export function PlatformBlock({ info, totals }: { info: PlatformInfo; totals?: PlatformTotals }) {
  const value = (k: MetricKey): number | null => (k === 'avgViewSec' ? totals?.avgViewSec ?? null : totals?.values[k] ?? null);
  return (
    <section aria-label={`${info.name} results`} className="rounded-[20px] bg-[#F6F7F8] p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h3 className="flex items-center gap-2.5 text-[18px] font-semibold">
          <PlatformMark platform={info.platform as SocialPlatform} size={30} />
          {info.name}
          <span aria-hidden className="inline-block h-0.5 w-5" style={{ background: SERIES_COLOR[info.platform] }} />
        </h3>
        <span className="text-[14px] text-[#4A4E55]">{totals?.posts ?? 0} post{totals?.posts === 1 ? '' : 's'} with results in this range</span>
      </div>
      <dl className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
        {TILE_ORDER.filter((k) => info.metrics[k] !== 'not-given').map((k) => {
          const state = info.metrics[k];
          const v = value(k);
          const shown = state === 'available' && v !== null;
          return (
            <div key={k} className="rounded-[14px] bg-white px-3 py-2.5">
              <dt className="text-[13px] text-[#4A4E55]">{METRIC_LABEL[k]}</dt>
              <dd className={shown ? 'font-tape-display text-[26px] font-medium leading-tight' : 'mt-1 text-[13px] leading-snug text-[#6B6F76]'}>
                {shown ? metricValue(k, v) : stateLine(state, info.name)}
              </dd>
            </div>
          );
        })}
      </dl>
      {info.viewDefinition && <p className="mt-3 text-[13px] text-[#4A4E55]">{info.viewDefinition}{info.platform === 'youtube' ? ' Watch time, shares and subscribers arrive from YouTube about two days late. Avg. view is weighted by each post’s views.' : ''} {notGivenLine(info.name, info.metrics)}</p>}
      {info.note && <p className="mt-1 text-[13px] text-[#4A4E55]" data-testid="results-platform-note">{info.note}</p>}
      {(totals?.partial ?? 0) > 0 && <p className="mt-1 text-[13px] text-[#4A4E55]">{totals?.partial} post{totals?.partial === 1 ? ' was' : 's were'} first read inside this range, so {totals?.partial === 1 ? 'it counts' : 'they count'} from that first reading.</p>}
      {info.reconnect.length > 0 && <AllowResults info={info} />}
    </section>
  );
}

/**
 * The calm upgrade line (like the Engager's "Answer comments from Cue: allow
 * it"): results need one more permission, asked for only now (consent per
 * purpose; the connect asks for 'analytics' and keeps publishing).
 */
function AllowResults({ info }: { info: PlatformInfo }) {
  const [problem, setProblem] = useState('');
  const allow = async () => {
    const r = await startConnect(info.platform as SocialPlatform, ['publish', 'analytics'], false);
    if (!r.ok) setProblem(r.message);
  };
  return (
    <p className="mt-1 text-[13px] text-[#2B2E33]">
      {info.reconnect.join(', ')}: {allowLine(info.metrics)}{' '}
      <button type="button" onClick={() => { void allow(); }} className={`font-medium underline ${FOCUS}`} data-testid="allow-results">Allow results</button>
      {problem && <span className="ml-2 text-[#C42A14]">{problem}</span>}
    </p>
  );
}

/** Platforms whose publishing is not in Cue yet: one quiet line, no numbers. */
export function NotYet({ platforms }: { platforms: PlatformInfo[] }) {
  const names = platforms.filter((p) => !p.ready).map((p) => p.name);
  if (!names.length) return null;
  const list = names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}` : names[0];
  return <p className="text-[14px] text-[#4A4E55]">{list}: results are not available in Cue yet.</p>;
}

/** Posts that gained the most views in the range, each with its own platform's number. */
export function TopPosts({ posts, onOpen }: { posts: TopPost[]; onOpen: (id: string) => void }) {
  if (!posts.length) return null;
  const maxBy = new Map<string, number>();
  for (const p of posts) maxBy.set(p.platform, Math.max(maxBy.get(p.platform) ?? 0, p.gain[headlineKey(p.gain)] ?? 0));
  return (
    <section aria-labelledby="top-posts">
      <h2 id="top-posts" className="font-tape-display text-[24px] font-medium">Top posts</h2>
      <p className="mt-1 text-[14px] text-[#4A4E55]">By views gained in this range (impressions on LinkedIn, which gives no views). Each number is its own platform’s count.</p>
      <ul className={`mt-4 ${LIST_CARD}`}>
        {posts.map((p) => {
          const max = maxBy.get(p.platform) || 1;
          const key = headlineKey(p.gain);
          const pct = Math.round(((p.gain[key] ?? 0) / max) * 100);
          return (
            <li key={p.id}>
              <button type="button" onClick={() => onOpen(p.id)} className={`relative flex w-full items-center gap-3 px-4 py-3 text-left hover:bg-[#F6F7F8] ${FOCUS}`} data-testid="top-post">
                <PlatformMark platform={p.platform} size={30} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium">{p.title || p.sourceName}</span>
                  <span className="block text-[13px] text-[#6B6F76]">{p.kind === 'clip' ? `Clip${p.clipScore !== undefined ? ` · score ${p.clipScore}` : ''}` : 'Video'} · {p.accountName}{p.partial ? ' · counted from its first reading' : ''}</span>
                  <span aria-hidden className="mt-1.5 block h-1 rounded-full bg-[#E3E5E8]"><span className="block h-1 rounded-full" style={{ width: `${pct}%`, background: SERIES_COLOR[p.platform] }} /></span>
                </span>
                <span className="shrink-0 text-right">
                  <span className="block font-semibold">{metricValue(key, p.gain[key])}</span>
                  <span className="block text-[12px] text-[#6B6F76]">{PLATFORM_NAME[p.platform]} {key}</span>
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
