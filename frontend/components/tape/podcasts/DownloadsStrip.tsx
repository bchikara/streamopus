'use client';

/**
 * Downloads at a glance: the all-time total and one bar a day for the last
 * 30 days (a single series in one ink, zero days drawn as a hairline so a
 * quiet day reads as zero, not missing). Counted with IAB-style dedupe on the
 * server (services/podcast/downloads.ts); per-episode totals sit in the list.
 */

export function DownloadsStrip({ total, days }: { total: number; days: Array<{ day: string; count: number }> }) {
  const max = Math.max(1, ...days.map((d) => d.count));
  const recent = days.reduce((s, d) => s + d.count, 0);
  const label = (d: { day: string; count: number }) => `${new Date(`${d.day}T00:00:00Z`).toLocaleDateString(undefined, { month: 'short', day: 'numeric', timeZone: 'UTC' })}: ${d.count} download${d.count === 1 ? '' : 's'}`;
  return (
    <div className="mt-3 rounded-[20px] border-[1.5px] border-black bg-white p-5">
      <div className="flex flex-wrap items-baseline gap-x-8 gap-y-1">
        <p><span className="font-tape-display text-[34px] font-medium tabular-nums" data-testid="podcast-downloads-total">{total}</span> <span className="text-[15px] text-[#4A4E55]">all time</span></p>
        <p><span className="font-tape-display text-[22px] font-medium tabular-nums">{recent}</span> <span className="text-[15px] text-[#4A4E55]">in the last {days.length} days</span></p>
      </div>
      <div role="img" aria-label={`Downloads per day, last ${days.length} days, most ${max === 1 && recent === 0 ? 0 : max} in a day`} className="mt-4 flex h-24 items-end gap-[3px]">
        {days.map((d) => (
          <span key={d.day} title={label(d)} className="flex-1 rounded-t-[3px] bg-black" style={{ height: d.count ? `${Math.max(6, (d.count / max) * 100)}%` : '2px', opacity: d.count ? 1 : 0.18 }} />
        ))}
      </div>
      <div className="mt-1.5 flex justify-between text-[12px] text-[#4A4E55]">
        <span>{days[0] ? label(days[0]).split(':')[0] : ''}</span><span>Today</span>
      </div>
      <p className="mt-3 text-[13px] text-[#4A4E55]">One download per listener per episode a day; bots and repeat streams are left out.</p>
    </div>
  );
}
