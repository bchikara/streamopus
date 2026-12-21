'use client';

import { tapeFontVars } from './fonts';
import { SiteFooter, SiteNav } from './SiteChrome';
import { LoadFailed } from './states/LoadFailed';
import { LinesSkeleton } from './states/Skeleton';
import { useApiData } from '@/lib/net/useApiData';
import { getData } from '@/lib/net/loadError';
import { AVAILABILITY_LABEL } from '@/lib/availability';

/**
 * Public status page (/status). Statuspage / Instatus pattern: one overall
 * sentence first, the team's notice under it when there is one, then a row
 * per part of Cue people recognise, then recent resolved notices. Calm
 * wording; red only for a real outage. Reads GET /api/status (plain states
 * only, never internal names) and refreshes every minute.
 */

type State = 'operational' | 'degraded' | 'outage';
/** 'coming-soon': a part this Cue has not turned on yet (lib/availability.ts), muted like Buffer's not-yet networks, never "Working". */
type Shown = State | 'coming-soon';
interface Notice { level: 'maintenance' | 'degraded' | 'outage'; body: string; startedAt: string; resolvedAt: string | null }
interface Status { overall: State; components: Array<{ id: string; label: string; state: Shown }>; notice: Notice | null; history: Notice[]; checkedAt: string }

const load = (): Promise<Status> => getData('/api/status', (b) => (typeof b.overall === 'string' ? (b as unknown as Status) : undefined));

const HEADLINE: Record<State, string> = {
  operational: 'Everything is working.',
  degraded: 'Some things are slow or partly down.',
  outage: 'Part of Cue is down.',
};
const WORD: Record<Shown, string> = { operational: 'Working', degraded: 'Degraded', outage: 'Down', 'coming-soon': AVAILABILITY_LABEL.soon };
const DOT: Record<Shown, string> = { operational: 'bg-[#C7F000] ring-1 ring-black', degraded: 'bg-black', outage: 'bg-[#FF3B1F]', 'coming-soon': 'bg-white ring-1 ring-[#A3A7AE]' };
const LEVEL: Record<Notice['level'], string> = { maintenance: 'Maintenance', degraded: 'Degraded', outage: 'Outage' };

const when = (iso: string) => new Date(iso).toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

function NoticeCard({ n }: { n: Notice }) {
  return (
    <div className="rounded-[18px] border-2 border-black bg-white p-5 shadow-[0_4px_0_0_#000]">
      <p className="text-[13px] font-semibold uppercase tracking-[0.06em] text-[#4A4E55]">{LEVEL[n.level]} since {when(n.startedAt)}</p>
      <p className="mt-2 text-[17px] leading-relaxed">{n.body}</p>
    </div>
  );
}

function Body({ s }: { s: Status }) {
  return (
    <>
      <p className="mt-6 flex items-center gap-3 text-[22px] font-medium">
        <span aria-hidden className={`h-3.5 w-3.5 rounded-full ${DOT[s.overall]}`} />{HEADLINE[s.overall]}
      </p>
      {s.notice && <div className="mt-6"><NoticeCard n={s.notice} /></div>}
      <ul className="mt-8 tape-list divide-y divide-[#E3E5E8] rounded-[20px] border-[1.5px] border-black bg-white">
        {s.components.map((c) => (
          <li key={c.id} className="flex items-center justify-between gap-4 px-5 py-4 text-[16px]">
            <span>{c.label}</span>
            <span className="flex items-center gap-2 text-[15px] text-[#4A4E55]"><span aria-hidden className={`h-2.5 w-2.5 rounded-full ${DOT[c.state] ?? DOT.operational}`} />{WORD[c.state] ?? WORD.operational}</span>
          </li>
        ))}
      </ul>
      <p className="mt-3 text-[13px] text-[#6B6F76]">Checked {when(s.checkedAt)}. Updates every minute.</p>
      <h2 className="mt-14 font-tape-display text-[24px] font-medium">Recent notices</h2>
      {s.history.length ? (
        <ul className="mt-4 space-y-4">
          {s.history.map((n) => (
            <li key={n.startedAt} className="rounded-[16px] bg-[#F6F7F8] px-5 py-4 text-[15px]">
              <p className="text-[13px] text-[#4A4E55]">{LEVEL[n.level]}, {when(n.startedAt)}{n.resolvedAt ? ` to ${when(n.resolvedAt)}` : ''}</p>
              <p className="mt-1">{n.body}</p>
            </li>
          ))}
        </ul>
      ) : <p className="mt-3 text-[15px] text-[#4A4E55]">Nothing in the last 90 days.</p>}
    </>
  );
}

export function StatusPage() {
  const data = useApiData('status', load, { pollMs: 60_000 });
  return (
    <main className={`${tapeFontVars} min-h-screen overflow-x-clip bg-white font-tape text-black antialiased`}>
      <SiteNav />
      <article className="mx-auto max-w-[760px] px-5 pb-28 pt-12 sm:px-8 sm:pt-20">
        <h1 className="font-tape-display text-[clamp(2.4rem,5vw,4.2rem)] font-medium leading-[1] tracking-[-0.03em]">Cue status</h1>
        {data.data ? <Body s={data.data} />
          : data.error ? <div className="mt-8"><LoadFailed error={data.error} what="the status" onRetry={data.retry} /></div>
            : <div className="mt-8"><LinesSkeleton label="Checking Cue" /></div>}
      </article>
      <SiteFooter />
    </main>
  );
}
