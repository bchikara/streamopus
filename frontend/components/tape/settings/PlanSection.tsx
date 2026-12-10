'use client';

import { useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { useApiData } from '@/lib/net/useApiData';
import { comingSoonLine } from '@/lib/availability';
import { LoadFailed } from '../states/LoadFailed';
import { LinesSkeleton } from '../states/Skeleton';
import { BTN_SECONDARY } from '../ui';
import { Group, Row } from './parts';
import { PlanCards } from './billing/PlanCards';
import { CancelButton, CancelPanel } from './billing/CancelPanel';
import { loadBilling, openPortal, startCheckout, statusLine, type BillingData, type BillingSummary, type Interval, type PaidPlanId, type UsageReport } from './billing/billingApi';

/**
 * Plan & billing. The plan card carries one calm status line (Notion's and
 * Loom's billing pages: "Renews on", "Ends on", "Update your card by") and
 * Manage billing / Invoices, which hand off to Stripe's Customer Portal
 * (Linear does the same: cards, cancel and invoices live with Stripe). Usage
 * is one bar per meter with what is left and when it resets (Descript,
 * Riverside, Vercel). Upgrades are plan cards with a Monthly / Yearly switch.
 * Returning from Checkout shows the resolved state and refreshes until the
 * plan arrives. Payments not set up: one line, buttons greyed, plan kept.
 * Cancel lives on the plan card itself, as easy to find as Upgrade
 * (billing/CancelPanel.tsx: Netflix/Spotify one-step cancel, Reactivate).
 */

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

function UsageGroup({ u }: { u: UsageReport }) {
  const [y, m] = u.period.split('-').map(Number);
  // Months are counted in UTC, so the reset date is shown in UTC too.
  const resets = new Date(Date.UTC(y, m, 1)).toLocaleDateString(undefined, { month: 'long', day: 'numeric', timeZone: 'UTC' });
  return (
    <Group title={`Usage this month (resets on ${resets})`}>
      <Meter label="AI hours" used={u.ai.usedSeconds} limit={u.ai.limitSeconds} show={hours} hint="Recording time that went through transcripts, moments and clips." />
      <Meter label="Streaming" used={u.stream.usedSeconds} limit={u.stream.limitSeconds} show={hours} hint="Time streamed live to YouTube, Twitch and other platforms." />
      <Meter label="Storage" used={u.storage.usedBytes} limit={u.storage.limitBytes} show={gb} hint="Every recording, upload and clip you keep. Items in the Trash count until they are deleted forever (after 30 days, or sooner from the Library Trash)." />
    </Group>
  );
}

interface CurrentProps { data: BillingData; busy: string | null; onPortal: () => void; startCancel: boolean; onChanged: (b: BillingSummary) => void }

function CurrentPlan({ data, busy, onPortal, startCancel, onChanged }: CurrentProps) {
  const { billing, plans } = data;
  const [confirming, setConfirming] = useState(false);
  const plan = plans.find((p) => p.id === billing.effectivePlan) ?? data.usage.plan;
  const sub = billing.subscription;
  const line = statusLine(billing);
  const live = sub?.status === 'active' || sub?.status === 'trialing' || sub?.status === 'past_due';
  const price = plan.price ? `$${plan.price} a month${sub?.interval === 'year' ? ', billed yearly' : ''}` : 'Free';
  return (
    <Group>
      <Row title={`${plan.name} plan`} hint={line?.text ?? 'A recording in progress is never stopped by a limit.'}>
        <div className="flex flex-wrap items-center justify-end gap-3">
          <span className="text-[15px] font-semibold">{price}</span>
          {billing.configured && live && !sub?.cancelAtPeriodEnd && !confirming && <CancelButton onClick={() => setConfirming(true)} disabled={busy !== null} />}
        </div>
      </Row>
      {line?.urgent && <p role="status" className="px-5 pb-3 text-[14px] font-medium text-[#C42A14]">Payment needed</p>}
      <CancelPanel billing={billing} planName={plan.name} startOpen={startCancel} onChanged={onChanged} open={confirming} setOpen={setConfirming} />
      {billing.canManage && (
        <Row title="Billing" hint="Change your card, update billing details or download invoices. Opens Stripe, our payment provider.">
          <div className="flex flex-wrap gap-2">
            <button type="button" className={BTN_SECONDARY} disabled={busy !== null} onClick={onPortal}>{busy === 'portal' ? 'Opening…' : 'Manage billing'}</button>
            <button type="button" className={BTN_SECONDARY} disabled={busy !== null} onClick={onPortal}>Invoices</button>
          </div>
        </Row>
      )}
    </Group>
  );
}

function useBillingActions(retry: () => void) {
  const [busy, setBusy] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const go = (url: string) => { window.location.assign(url); };
  const choose = async (plan: PaidPlanId, interval: Interval) => {
    setBusy(`${plan}-${interval}`); setNote(null);
    const r = await startCheckout(plan, interval);
    if (r.ok && r.url) { go(r.url); return; }
    setBusy(null);
    if (r.ok) { setNote('Plan changed. It shows here in a moment.'); window.setTimeout(retry, 2500); return; }
    setNote(r.message);
  };
  const portal = async () => {
    setBusy('portal'); setNote(null);
    const r = await openPortal();
    if (r.ok && r.url) { go(r.url); return; }
    setBusy(null);
    if (!r.ok) setNote(r.message);
  };
  return { busy, note, choose, portal };
}

export function PlanSection() {
  const params = useSearchParams();
  const returned = params.get('checkout');
  // Back from Checkout: refresh every few seconds until the webhook has put the plan on.
  const [polling, setPolling] = useState(returned === 'done');
  const q = useApiData<BillingData>('billing', loadBilling, polling ? { pollMs: 4000 } : {});
  const { busy, note, choose, portal } = useBillingActions(q.retry);
  const data = q.data;
  const live = data?.billing.subscription?.status;
  useEffect(() => { if (live === 'active' || live === 'trialing') setPolling(false); }, [live]);
  if (!data && q.error) return <LoadFailed error={q.error} what="your plan" onRetry={q.retry} />;
  if (!data) return <div className="rounded-[20px] border-[1.5px] border-[#E3E5E8] p-5"><LinesSkeleton label="Loading your plan" lines={6} /></div>;
  const { billing } = data;
  const arrived = billing.subscription?.status === 'active' || billing.subscription?.status === 'trialing';
  return (
    <div className="space-y-8">
      {!billing.configured && <p role="note" className="rounded-[12px] bg-[#F6F7F8] px-4 py-3 text-[14px] text-black">{comingSoonLine('Paid plans', 'You stay on your current plan.', true)}</p>}
      {returned === 'done' && <p role="status" className="rounded-[12px] bg-[#F6F7F8] px-4 py-3 text-[14px] text-black">{arrived ? 'Payment received. Your plan is on.' : 'Payment received. Your plan updates here in a moment.'}</p>}
      {returned === 'cancelled' && <p role="status" className="rounded-[12px] bg-[#F6F7F8] px-4 py-3 text-[14px] text-black">Checkout closed. Nothing was charged.</p>}
      {note && <p role="status" className="rounded-[12px] bg-[#F6F7F8] px-4 py-3 text-[14px] text-black">{note}</p>}
      <CurrentPlan data={data} busy={busy} onPortal={() => void portal()} startCancel={params.get('do') === 'cancel'} onChanged={(b) => q.setData({ ...data, billing: b })} />
      <UsageGroup u={data.usage} />
      <Group title="Plans">
        <PlanCards plans={data.plans} billing={billing} busy={busy} onChoose={(p, i) => void choose(p, i)} />
        <p className="px-5 pb-4 text-[13px] text-[#6B6F76]">Prices in US dollars; tax is added at checkout where it applies. Questions about plans: <a href="/contact" className="font-medium text-black underline underline-offset-2">talk to us</a>. <a href="/refunds" className="font-medium text-black underline underline-offset-2">Refund policy</a>.</p>
      </Group>
    </div>
  );
}
