'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { compact, shortDay } from '@/lib/social/insightsFormat';
import { byAge, getAudience, shareLabel, type AudienceAccount, type Share } from '@/lib/social/audienceApi';
import { PlatformMark } from './PlatformMark';
import { CompetitorsPanel } from './CompetitorsPanel';
import { RowsSkeleton } from '../states/Skeleton';
import { FOCUS } from '../ui';

/**
 * Publish > Audience (social-demographics-competitors). YouTube Studio's
 * Audience tab: per channel, age and gender, top countries and devices as
 * horizontal share bars with the number written beside each (no pie charts,
 * no colour-only meaning), the window they cover said once. A platform that
 * gives nothing says so in place, on its own card, so one missing platform
 * never blanks the page. Below: followed channels next to your own
 * (CompetitorsPanel, Metricool's competitor table).
 */

const pct = (s: number): string => `${(s * 100).toFixed(s < 0.1 ? 1 : 0)}%`;

function Bars({ title, kind, rows }: { title: string; kind: 'age' | 'gender' | 'country' | 'device'; rows: Share[] }) {
  return (
    <figure className="min-w-0" data-testid={`audience-${kind}`}>
      <figcaption className="text-[14px] font-semibold">{title}</figcaption>
      {rows.length ? (
        <ul className="mt-2 space-y-1.5">
          {rows.map((r) => (
            <li key={r.key} className="grid grid-cols-[96px_minmax(0,1fr)_48px] items-center gap-2 text-[13px]">
              <span className="truncate text-[#2B2E33]">{shareLabel(kind, r.key)}</span>
              <span className="h-2.5 rounded-full bg-[#F6F7F8]" aria-hidden><span className="block h-2.5 rounded-full bg-black" style={{ width: `${Math.max(1, r.share * 100)}%` }} /></span>
              <span className="text-right tabular-nums text-[#4A4E55]">{pct(r.share)}</span>
            </li>
          ))}
        </ul>
      ) : <p className="mt-2 text-[13px] text-[#6B6F76]">Not shared for this window.</p>}
    </figure>
  );
}

function AccountCard({ a }: { a: AudienceAccount }) {
  const s = a.snapshot;
  return (
    <section aria-label={`Audience of ${a.name}`} data-testid="audience-card" data-state={a.state} className="rounded-[20px] border border-[#E3E5E8] bg-white p-5">
      <h3 className="flex items-center gap-2 text-[16px] font-semibold"><PlatformMark platform={a.platform} size={26} />{a.name}</h3>
      {s ? (
        <>
          <p className="mt-1 text-[13px] text-[#6B6F76]">{shortDay(s.from)} to {shortDay(s.to)}{s.views !== undefined ? ` · ${compact(s.views)} views` : ''} · read {shortDay(s.day)}</p>
          <div className="mt-4 grid gap-6 sm:grid-cols-2">
            <Bars title="Age" kind="age" rows={byAge(s.age)} />
            <Bars title="Gender" kind="gender" rows={s.gender} />
            <Bars title="Top countries" kind="country" rows={s.country} />
            <Bars title="Devices" kind="device" rows={s.device} />
          </div>
          <p className="mt-4 text-[12px] text-[#6B6F76]">Shares of viewers (age, gender) and of views (countries, devices), as YouTube gives them. Groups too small to share are left out.</p>
        </>
      ) : (
        <p className="mt-2 text-[14px] text-[#4A4E55]" data-testid="audience-message">
          {a.message}
          {a.state === 'needs-permission' && <> <Link href="/dashboard/publish?tab=results" className={`underline ${FOCUS}`}>Go to Results</Link></>}
          {a.state === 'reconnect' && <> <Link href="/dashboard/settings?s=publishing" className={`underline ${FOCUS}`}>Open Settings</Link></>}
        </p>
      )}
      {a.error && <p className="mt-2 text-[13px] text-[#6B6F76]">Last read did not work: {a.error}</p>}
    </section>
  );
}

export function AudienceView() {
  const [accounts, setAccounts] = useState<AudienceAccount[] | null>(null);
  const [error, setError] = useState('');
  const load = useCallback(async () => {
    const r = await getAudience();
    if (r.ok) { setAccounts(r.value); setError(''); } else setError(r.message);
  }, []);
  useEffect(() => { void load(); }, [load]);

  return (
    <div className="mt-10 space-y-10" data-testid="audience-view">
      <div className="space-y-4">
        <h2 className="font-tape-display text-[24px] font-medium">Who watches</h2>
        {error && !accounts ? <p role="alert" className="text-[15px] text-[#C42A14]">{error} <button type="button" onClick={() => { void load(); }} className={`underline ${FOCUS}`}>Try again</button></p>
          : !accounts ? <RowsSkeleton label="Loading your audience" rows={3} />
            : accounts.length === 0 ? (
              <p data-testid="audience-empty" className="rounded-[20px] bg-[#F6F7F8] p-6 text-[15px]">
                Connect a channel in <Link href="/dashboard/settings?s=publishing" className={`underline ${FOCUS}`}>Settings</Link> to see who watches.
              </p>
            ) : <div className="grid gap-4 lg:grid-cols-2">{accounts.map((a) => <AccountCard key={a.accountId} a={a} />)}</div>}
      </div>
      <CompetitorsPanel />
    </div>
  );
}
