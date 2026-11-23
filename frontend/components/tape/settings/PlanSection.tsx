'use client';

import { getData } from '@/lib/net/loadError';
import { useApiData } from '@/lib/net/useApiData';
import { LoadFailed } from '../states/LoadFailed';
import { LinesSkeleton } from '../states/Skeleton';
import { Group, Row } from './parts';

/**
 * Plan & usage: this month's AI hours, streaming hours and storage against
 * the plan (Descript's and Riverside's usage pages: one bar per meter, what is
 * left and when it resets), and the plans side by side. Paying arrives with
 * billing; until then the page says so plainly.
 */

interface Plan { id: string; name: string; price: number; aiHours: number; streamHours: number; storageGb: number }
interface Report {
  plan: Plan; period: string; enforced: boolean;
  ai: { usedSeconds: number; limitSeconds: number };
  stream: { usedSeconds: number; limitSeconds: number };
  storage: { usedBytes: number; limitBytes: number };
}

const hours = (s: number) => (s < 3600 ? `${Math.round(s / 60)} min` : `${(s / 3600).toFixed(s < 36000 ? 1 : 0).replace(/\.0$/, '')} h`);
const gb = (b: number) => (b < 1e9 ? `${Math.round(b / 1e6)} MB` : `${(b / 1e9).toFixed(b < 1e10 ? 1 : 0).replace(/\.0$/, '')} GB`);

function Meter({ label, used, limit, show, hint }: { label: string; used: number; limit: number; show: (n: number) => string; hint: string }) {
  const pct = limit > 0 ? Math.min(100, (used / limit) * 100) : 0;
  const over = used >= limit;
  return (
    <Row title={label} hint={hint} stack>
      <div>
        <div className="flex items-baseline justify-between gap-3 text-[14px]">
          <span className="font-medium tabular-nums">{show(used)} of {show(limit)}</span>
          <span className={`tabular-nums ${over ? 'font-semibold text-[#C42A14]' : 'text-[#4A4E55]'}`}>{over ? 'Used up' : `${show(Math.max(0, limit - used))} left`}</span>
        </div>
        <div className="mt-2 h-2 overflow-hidden rounded-full bg-[#E3E5E8]" role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(pct)}>
          <div className={`h-full rounded-full ${over ? 'bg-[#FF3B1F]' : pct > 80 ? 'bg-[#FFB020]' : 'bg-black'}`} style={{ width: `${pct}%` }} />
        </div>
      </div>
    </Row>
  );
}

export function PlanSection() {
  const q = useApiData<{ usage: Report; plans: Plan[] }>('usage', () => getData('/api/usage', (b) => (b.usage && Array.isArray(b.plans) ? { usage: b.usage as Report, plans: b.plans as Plan[] } : undefined)));
  const data = q.data;
  if (!data && q.error) return <LoadFailed error={q.error} what="your usage" onRetry={q.retry} />;
  if (!data) return <div className="rounded-[20px] border-[1.5px] border-[#E3E5E8] p-5"><LinesSkeleton label="Loading your usage" lines={6} /></div>;
  const { usage: u, plans } = data;
  const [y, m] = u.period.split('-').map(Number);
  // Months are counted in UTC, so the reset date is shown in UTC too.
  const resets = new Date(Date.UTC(y, m, 1)).toLocaleDateString(undefined, { month: 'long', day: 'numeric', timeZone: 'UTC' });

  return (
    <div className="space-y-8">
      <Group>
        <Row title={`${u.plan.name} plan`} hint={`Usage resets on ${resets}. A recording in progress is never stopped by a limit.`}>
          <span className="text-[15px] font-semibold">{u.plan.price ? `$${u.plan.price} a month` : 'Free'}</span>
        </Row>
        <Meter label="AI hours" used={u.ai.usedSeconds} limit={u.ai.limitSeconds} show={hours} hint="Recording time that went through transcripts, moments and clips." />
        <Meter label="Streaming" used={u.stream.usedSeconds} limit={u.stream.limitSeconds} show={hours} hint="Time streamed live to YouTube, Twitch and other platforms." />
        <Meter label="Storage" used={u.storage.usedBytes} limit={u.storage.limitBytes} show={gb} hint="Every recording, upload and clip you keep." />
      </Group>

      <Group title="Plans">
        <div className="grid gap-3 p-4 sm:grid-cols-2 lg:grid-cols-4">
          {plans.map((p) => (
            <div key={p.id} className={`rounded-[16px] border-[1.5px] p-4 ${p.id === u.plan.id ? 'border-black bg-[#F6F7F8]' : 'border-[#E3E5E8]'}`}>
              <p className="flex items-center justify-between gap-2 text-[15px] font-semibold">{p.name}{p.id === u.plan.id && <span className="rounded-full bg-[#C7F000] px-2 py-0.5 text-[11px]">Yours</span>}</p>
              <p className="mt-1 text-[22px] font-semibold tabular-nums">{p.price ? `$${p.price}` : '$0'}<span className="text-[13px] font-normal text-[#6B6F76]"> / month</span></p>
              <ul className="mt-3 space-y-1 text-[14px] text-[#4A4E55]">
                <li>{p.aiHours} AI hours</li>
                <li>{p.streamHours} streaming hours</li>
                <li>{p.storageGb >= 1000 ? `${p.storageGb / 1000} TB` : `${p.storageGb} GB`} storage</li>
              </ul>
            </div>
          ))}
        </div>
        <p className="px-5 pb-4 text-[13px] text-[#6B6F76]">Paid plans open with billing. Questions about plans: <a href="/contact" className="font-medium text-black underline underline-offset-2">talk to us</a>.</p>
      </Group>
    </div>
  );
}
