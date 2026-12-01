'use client';

import { useApiData } from '@/lib/net/useApiData';
import { loadScoring, type ScoringInsight } from '@/lib/social/insightsApi';
import { PLATFORM_NAME } from '@/lib/social/socialApi';
import { ScoreScatter, SERIES_COLOR } from './ResultsCharts';

/**
 * Did the moment score pick the clips that did well? Linear insights'
 * shape: one chart and the sentence it supports. Clips are compared at the
 * same age (views a week after posting; LinkedIn's impressions, as it
 * gives no views), on each platform separately. The
 * sentence holds back until enough clips have a week of results, so a
 * couple of lucky posts never read as a verdict. Hidden until a clip has
 * been posted; quiet when loading fails (the overview above says the rest).
 */

const NAME: Record<string, string> = PLATFORM_NAME;
const measure = (platform: string): string => (platform === 'linkedin' ? 'impressions' : 'views');

export function ScoringPanel({ onOpen }: { onOpen: (id: string) => void }) {
  const q = useApiData<ScoringInsight>('insights:scoring', loadScoring);
  const platforms = q.data?.platforms ?? [];
  if (!platforms.length) return null;
  return (
    <section aria-labelledby="score-check" data-testid="score-check">
      <h2 id="score-check" className="font-tape-display text-[24px] font-medium">Moment score vs. views</h2>
      <p className="mt-1 text-[14px] text-[#4A4E55]">Each dot is a posted clip: the score Cue gave the moment, against its views a week after posting.</p>
      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        {platforms.map((p) => (
          <div key={p.platform} className="rounded-[20px] border-[1.5px] border-black bg-white p-4">
            <h3 className="text-[16px] font-semibold">{NAME[p.platform]}</h3>
            <p className="mt-1 text-[15px]">{p.sentence}</p>
            <p className="mt-0.5 text-[13px] text-[#6B6F76]">
              {p.n} clip{p.n === 1 ? '' : 's'} with a week of results{p.waiting ? `, ${p.waiting} still under a week old` : ''}{p.rho !== null && p.n >= (q.data?.minClips ?? 8) ? ` · rank correlation ${p.rho.toFixed(2)}` : ''}
            </p>
            {p.points.length > 0 && (
              <div className="mt-3">
                <ScoreScatter points={p.points.map((x) => ({ id: x.postId, x: x.score, y: x.views7d, title: x.title }))} color={SERIES_COLOR[p.platform]} onPick={onOpen}
                  label={`${NAME[p.platform]} clips: moment score against ${measure(p.platform)} a week in, log scale`} />
                <p className="mt-1 text-[12px] text-[#6B6F76]">{measure(p.platform) === 'views' ? 'Views' : 'Impressions'} on a log scale, so one big hit does not flatten the rest.</p>
              </div>
            )}
          </div>
        ))}
      </div>
    </section>
  );
}
