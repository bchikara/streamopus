'use client';

import { useEffect, useState } from 'react';
import { Sparkles } from 'lucide-react';
import { BTN_SECONDARY } from '../ui';
import { loadBestTimes, slotLabel, suggestTime, type BestTimes as Best } from '@/lib/social/bestTimes';
import { formatInZone, zoneAbbr } from '@/lib/social/zoned';
import { PLATFORM_NAME } from '@/lib/social/socialApi';

/**
 * Best times to post, under the scheduler (social-best-time). Pattern:
 * Metricool's and Later's best-time suggestions (your own results first) with
 * Buffer's honesty: until a platform has enough posts with results, the times
 * are labelled "Typical for <platform>", never presented as yours. "Suggest a
 * time" fills Pick a time with the earliest best time among the platforms the
 * post goes to; nothing is scheduled until the person posts.
 */
export function BestTimes({ platforms, onPick }: { platforms: string[]; onPick: (atMs: number) => void }) {
  const [best, setBest] = useState<Best | null>(null);
  useEffect(() => {
    let live = true;
    void loadBestTimes(Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC').then((b) => { if (live) setBest(b); });
    return () => { live = false; };
  }, []);
  const rows = (best?.platforms ?? []).filter((p) => platforms.includes(p.platform));
  if (!best || rows.length === 0) return null;
  const pick = suggestTime(best, platforms);
  return (
    <div className="space-y-1.5 rounded-[16px] bg-[#F6F7F8] px-3 py-2.5" data-testid="best-times">
      {rows.map((p) => (
        <p key={p.platform} className="text-[13px] text-[#2B2E33]">
          <span className="font-medium">{p.source === 'yours' ? `Best for ${platformName(p.platform)}` : `Typical for ${platformName(p.platform)}`}:</span>{' '}
          {p.slots.map(slotLabel).join(', ')}
          <span className="text-[#6B6F76]"> · {p.source === 'yours' ? `from your ${p.posts} posts` : `not yet yours (${p.posts} of ${best.minPosts} posts with results)`}</span>
        </p>
      ))}
      <p className="text-[12px] text-[#6B6F76]">Times in {best.timeZone.replace(/_/g, ' ')}.</p>
      {pick && (
        <button type="button" className={BTN_SECONDARY} onClick={() => onPick(pick.at)} data-testid="suggest-time">
          <Sparkles size={14} aria-hidden /> Suggest a time: {formatInZone(pick.at, best.timeZone)} {zoneAbbr(pick.at, best.timeZone)}
        </button>
      )}
    </div>
  );
}

const platformName = (p: string): string => (PLATFORM_NAME as Record<string, string>)[p] ?? p;
