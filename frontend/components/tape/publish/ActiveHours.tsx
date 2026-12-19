'use client';

import { hourLabel, localHours, type HourShare } from '@/lib/social/audienceHours';

/**
 * When followers are online (Instagram's online_followers). Instagram
 * Insights' "Most active times": 24 thin columns for the day in the viewer's
 * own time, the busiest hours named in words above them so the answer never
 * depends on reading bar heights or colour. Heights are shares of the
 * busiest hour, as Instagram gives no absolute count Cue would show.
 */
export function ActiveHours({ hours }: { hours: HourShare[] }) {
  const { bars, busiest } = localHours(hours);
  return (
    <figure className="mt-6 min-w-0" data-testid="audience-hours">
      <figcaption className="text-[14px] font-semibold">When your followers are online</figcaption>
      {busiest.length ? (
        <>
          <p className="mt-1 text-[13px] text-[#4A4E55]" data-testid="audience-busiest">Busiest: {busiest.map(hourLabel).join(', ')} (your time, last 7 days)</p>
          <div className="mt-2 flex h-16 items-end gap-[2px]" aria-hidden>
            {bars.map((b) => (
              <span key={b.hour} title={`${hourLabel(b.hour)}: ${Math.round(b.share * 100)}% of the busiest hour`}
                className={`min-w-0 flex-1 rounded-t-[3px] ${busiest.includes(b.hour) ? 'bg-black' : 'bg-[#C9CDD2]'}`} style={{ height: `${Math.max(4, b.share * 100)}%` }} />
            ))}
          </div>
          <div className="mt-1 flex justify-between text-[11px] text-[#6B6F76]" aria-hidden><span>12 am</span><span>6 am</span><span>12 pm</span><span>6 pm</span><span>11 pm</span></div>
        </>
      ) : <p className="mt-2 text-[13px] text-[#6B6F76]">Instagram did not share online times for this week.</p>}
    </figure>
  );
}
