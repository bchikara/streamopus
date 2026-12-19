'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { compact, shortDay } from '@/lib/social/insightsFormat';
import { byAge, getAudience, shareLabel, type AudienceAccount, type AudienceSnapshot, type Share, type ShareKind } from '@/lib/social/audienceApi';
import { PlatformMark } from './PlatformMark';
import { CompetitorsPanel } from './CompetitorsPanel';
import { ActiveHours } from './ActiveHours';
import { RowsSkeleton } from '../states/Skeleton';
import { FOCUS } from '../ui';

/**
 * Publish > Audience (social-demographics-competitors). YouTube Studio's
 * Audience tab and Instagram's Insights "Total followers": per account, age
 * and gender, top countries and cities, devices or active hours as
 * horizontal share bars with the number written beside each (no pie charts,
 * no colour-only meaning), the window they cover said once. Each platform
 * shows only the sections it gives, and says in place what it leaves out and
 * why (Meta Business Suite's per-section notes): Facebook gives no age,
 * gender or hours for Pages; Instagram and Facebook give nothing under 100
 * followers, said with the account's own count. One missing platform never
 * blanks the page. Below: followed accounts next to your own (CompetitorsPanel).
 */

const pct = (s: number): string => `${(s * 100).toFixed(s < 0.1 ? 1 : 0)}%`;

const SECTIONS: Record<string, ShareKind[]> = {
  youtube: ['age', 'gender', 'country', 'device'],
  instagram: ['age', 'gender', 'country', 'city'],
  facebook: ['country', 'city'],
};
const TITLE: Record<ShareKind, string> = { age: 'Age', gender: 'Gender', country: 'Top countries', city: 'Top cities', device: 'Devices' };

function Bars({ title, kind, rows }: { title: string; kind: ShareKind; rows: Share[] }) {
  return (
    <figure className="min-w-0" data-testid={`audience-${kind}`}>
      <figcaption className="text-[14px] font-semibold">{title}</figcaption>
      {rows.length ? (
        <ul className="mt-2 space-y-1.5">
          {rows.map((r) => (
            <li key={r.key} className="grid grid-cols-[minmax(0,112px)_minmax(0,1fr)_48px] items-center gap-2 text-[13px]">
              <span className="truncate text-[#2B2E33]" title={shareLabel(kind, r.key)}>{shareLabel(kind, r.key)}</span>
              <span className="h-2.5 rounded-full bg-[#F6F7F8]" aria-hidden><span className="block h-2.5 rounded-full bg-black" style={{ width: `${Math.max(1, r.share * 100)}%` }} /></span>
              <span className="text-right tabular-nums text-[#4A4E55]">{pct(r.share)}</span>
            </li>
          ))}
        </ul>
      ) : <p className="mt-2 text-[13px] text-[#6B6F76]">Not shared for this window.</p>}
    </figure>
  );
}

function windowLine(platform: string, s: AudienceSnapshot): string {
  if (platform === 'youtube') return `${shortDay(s.from)} to ${shortDay(s.to)}${s.views !== undefined ? ` · ${compact(s.views)} views` : ''} · read ${shortDay(s.day)}`;
  return `${s.followers !== undefined ? `${compact(s.followers)} followers · ` : ''}read ${shortDay(s.day)}`;
}

function basisLine(platform: string): string {
  if (platform === 'youtube') return 'Shares of viewers (age, gender) and of views (countries, devices), as YouTube gives them. Groups too small to share are left out.';
  return `Shares of followers, as ${platform === 'instagram' ? 'Instagram' : 'Facebook'} gives them. Groups too small to share are left out.`;
}

function Shares({ a, s }: { a: AudienceAccount; s: AudienceSnapshot }) {
  const kinds = SECTIONS[a.platform] ?? SECTIONS.youtube;
  return (
    <>
      <p className="mt-1 text-[13px] text-[#6B6F76]">{windowLine(a.platform, s)}</p>
      <div className="mt-4 grid gap-6 sm:grid-cols-2">
        {kinds.map((k) => <Bars key={k} title={TITLE[k]} kind={k} rows={k === 'age' ? byAge(s.age) : s[k]} />)}
      </div>
      {a.platform === 'instagram' && <ActiveHours hours={s.hours} />}
      <p className="mt-4 text-[12px] text-[#6B6F76]">{basisLine(a.platform)}</p>
      {a.note && <p className="mt-1 text-[12px] text-[#6B6F76]" data-testid="audience-note">{a.note}</p>}
    </>
  );
}

function AccountCard({ a }: { a: AudienceAccount }) {
  return (
    <section aria-label={`Audience of ${a.name}`} data-testid="audience-card" data-platform={a.platform} data-state={a.state} className="rounded-[20px] border border-[#E3E5E8] bg-white p-5">
      <h3 className="flex items-center gap-2 text-[16px] font-semibold"><PlatformMark platform={a.platform} size={26} />{a.name}</h3>
      {a.snapshot ? <Shares a={a} s={a.snapshot} /> : (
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
        <h2 className="font-tape-display text-[24px] font-medium">Who follows and watches</h2>
        {error && !accounts ? <p role="alert" className="text-[15px] text-[#C42A14]">{error} <button type="button" onClick={() => { void load(); }} className={`underline ${FOCUS}`}>Try again</button></p>
          : !accounts ? <RowsSkeleton label="Loading your audience" rows={3} />
            : accounts.length === 0 ? (
              <p data-testid="audience-empty" className="rounded-[20px] bg-[#F6F7F8] p-6 text-[15px]">
                Connect an account in <Link href="/dashboard/settings?s=publishing" className={`underline ${FOCUS}`}>Settings</Link> to see who follows and watches.
              </p>
            ) : <div className="grid gap-4 lg:grid-cols-2">{accounts.map((a) => <AccountCard key={a.accountId} a={a} />)}</div>}
      </div>
      <CompetitorsPanel />
    </div>
  );
}
