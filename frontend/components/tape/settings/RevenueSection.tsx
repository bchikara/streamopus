'use client';

import { useMemo, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { Download, Loader2 } from 'lucide-react';
import { useApiData } from '@/lib/net/useApiData';
import { hostFetch } from '../webinar/api';
import { LoadFailed } from '../states/LoadFailed';
import { LinesSkeleton } from '../states/Skeleton';
import { BTN_SECONDARY, SEGMENT, SEGMENTED, SELECTED } from '../ui';
import { Group } from './parts';
import { money } from '@/lib/money/api';
import { loadRevenue, revenueCsvPath, type Breakdown, type CurrencyReport, type MemberStats, type RevenueView } from '@/lib/money/products';
import { RevenueChart } from './RevenueChart';

/**
 * Settings > Revenue (YouTube Studio's Revenue tab, Patreon's earnings,
 * Gumroad's sales analytics): one range picker, four totals (gross, refunds,
 * Cue's fee, net), then where it came from (tickets, tips, memberships,
 * products) and which show and product earned it, net by month as a chart
 * stacked by source (RevenueChart.tsx), plus membership MRR and churn. Only payments Stripe confirmed; nothing estimated. Each
 * currency is its own report, never converted. CSV for the accountant.
 */

const DAY = 86_400_000;
const RANGES = [
  { id: '30', label: '30 days', ms: 30 * DAY },
  { id: '90', label: '90 days', ms: 90 * DAY },
  { id: '365', label: '12 months', ms: 365 * DAY },
  { id: 'all', label: 'All time', ms: 3 * 365 * DAY },
] as const;
const SOURCE: Record<string, string> = { tickets: 'Tickets and paid replays', tips: 'Tips', memberships: 'Memberships', products: 'Products and pay-per-view' };

function Tile({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="rounded-[16px] border-[1.5px] border-[#E3E5E8] bg-white px-4 py-3">
      <p className="text-[13px] text-[#4A4E55]">{label}</p>
      <p className="font-tape-display text-[24px] font-medium tabular-nums">{value}</p>
      {hint && <p className="text-[12px] text-[#4A4E55]">{hint}</p>}
    </div>
  );
}

function Table({ title, rows, name, cur, unit = 'Sales', empty }: { title: string; rows: Breakdown[]; name: (k: string) => string; cur: string; unit?: string; empty?: ReactNode }) {
  if (!rows.length) return empty ? <Group title={title}><p className="px-5 py-4 text-[14px] text-[#4A4E55]" data-revenue-empty-table>{empty}</p></Group> : null;
  return (
    <Group title={title}>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[480px] text-left text-[14px]">
          <thead className="text-[13px] text-[#4A4E55]"><tr><th className="px-5 py-2 font-medium">Name</th><th className="px-3 py-2 text-right font-medium">{unit}</th><th className="px-3 py-2 text-right font-medium">Gross</th><th className="px-3 py-2 text-right font-medium">Refunds</th><th className="px-5 py-2 text-right font-medium">Net</th></tr></thead>
          <tbody className="divide-y divide-[#E3E5E8]">
            {rows.map((r) => (
              <tr key={r.key} data-revenue-row={r.key || 'none'}>
                <td className="px-5 py-2">{name(r.key)}</td><td className="px-3 py-2 text-right tabular-nums">{r.totals.count}</td>
                <td className="px-3 py-2 text-right tabular-nums">{money(r.totals.gross, cur)}</td><td className="px-3 py-2 text-right tabular-nums">{money(r.totals.refunds, cur)}</td>
                <td className="px-5 py-2 text-right font-semibold tabular-nums">{money(r.totals.net, cur)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Group>
  );
}

function Members({ m }: { m: MemberStats }) {
  return (
    <div className="grid gap-3 sm:grid-cols-3" data-member-stats>
      <Tile label="Monthly recurring" value={money(m.mrr, m.currency)} hint={`${m.active} member${m.active === 1 ? '' : 's'} paying now`} />
      <Tile label="Churn, last 30 days" value={m.churnRate === null ? 'None yet' : `${Math.round(m.churnRate * 1000) / 10}%`} hint="Members who ended, of those at the start" />
      <Tile label="In this range" value={`${m.joined} joined`} hint={`${m.ended} ended`} />
    </div>
  );
}

function Report({ c, v, members }: { c: CurrencyReport; v: RevenueView; members?: MemberStats }) {
  const show = (k: string) => (k ? v.shows[k] ?? 'Deleted show' : 'Not tied to a show');
  return (
    <div className="space-y-6" data-revenue-currency={c.currency}>
      <div className="grid gap-3 sm:grid-cols-4" data-revenue-totals>
        <Tile label="Gross" value={money(c.totals.gross, c.currency)} hint={`${c.totals.count} payment${c.totals.count === 1 ? '' : 's'}`} />
        <Tile label="Refunds" value={money(c.totals.refunds, c.currency)} />
        <Tile label="Cue fee" value={money(c.totals.fees, c.currency)} />
        <Tile label="Net to you" value={money(c.totals.net, c.currency)} hint="Before Stripe's card fees" />
      </div>
      {members && <Members m={members} />}
      <RevenueChart c={c} />
      <Table title="By source" rows={c.bySource} name={(k) => SOURCE[k] ?? k} cur={c.currency} />
      <Table title="By show" rows={c.byShow} name={show} cur={c.currency} />
      <Table
        title="By product" rows={c.byProduct} name={(k) => v.products[k] ?? 'Removed product'} cur={c.currency} unit="Units"
        empty={<>No products or pay-per-view sold in {c.currency.toUpperCase()} in this range. <Link href="/dashboard/settings?s=products" className="font-medium text-black underline underline-offset-2">Products</Link></>}
      />
    </div>
  );
}

function CsvButton({ from, to }: { from: number; to: number }) {
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');
  const go = async () => {
    setBusy(true); setNote('');
    try {
      const r = await hostFetch(revenueCsvPath(from, to));
      if (!r.ok) throw new Error(String(r.status));
      const url = URL.createObjectURL(await r.blob());
      const a = document.createElement('a');
      a.href = url; a.download = /filename="([^"]+)"/.exec(r.headers.get('Content-Disposition') ?? '')?.[1] ?? 'cue-revenue.csv';
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch { setNote('The CSV did not download. Try again.'); }
    setBusy(false);
  };
  return <span className="flex items-center gap-2"><button type="button" onClick={() => void go()} disabled={busy} className={BTN_SECONDARY} data-revenue-csv>{busy ? <Loader2 size={15} className="animate-spin" /> : <Download size={15} aria-hidden />} Download CSV</button>{note && <span role="status" className="text-[13px] text-[#C42A14]">{note}</span>}</span>;
}

export function RevenueSection() {
  const [range, setRange] = useState<(typeof RANGES)[number]['id']>('30');
  const [cur, setCur] = useState<string | null>(null);
  const span = useMemo(() => { const to = Date.now(); return { from: to - (RANGES.find((r) => r.id === range)?.ms ?? 30 * DAY), to }; }, [range]);
  const { data: v, error, loading, retry } = useApiData<RevenueView>(`money-revenue:${range}`, () => loadRevenue(span.from, span.to));
  const picker = (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div role="radiogroup" aria-label="Range" className={SEGMENTED}>
        {RANGES.map((r) => <button key={r.id} type="button" role="radio" aria-checked={range === r.id} onClick={() => setRange(r.id)} className={`${SEGMENT} ${range === r.id ? SELECTED : ''}`}>{r.label}</button>)}
      </div>
      {v && v.currencies.length > 0 && <CsvButton from={span.from} to={span.to} />}
    </div>
  );
  if (loading && !v) return <div className="space-y-4">{picker}<div className="rounded-[20px] border-[1.5px] border-[#E3E5E8] p-5"><LinesSkeleton label="Loading revenue" lines={4} /></div></div>;
  if (!v) return error ? <LoadFailed error={error} what="your revenue" onRetry={retry} /> : null;
  if (!v.everSold) return <div className="space-y-4">{picker}<p className="text-[15px] text-[#4A4E55]" data-revenue-empty>No money in yet. Sell tickets, take tips, open memberships or put a <Link href="/dashboard/settings?s=products" className="font-medium text-black underline underline-offset-2">product</Link> on sale, and every payment shows here.</p></div>;
  const shown = v.currencies.find((c) => c.currency === cur) ?? v.currencies[0];
  return (
    <div className="space-y-6">
      {picker}
      {v.currencies.length > 1 && (
        <div role="radiogroup" aria-label="Currency" className={`${SEGMENTED} w-fit`}>
          {v.currencies.map((c) => <button key={c.currency} type="button" role="radio" aria-checked={shown?.currency === c.currency} onClick={() => setCur(c.currency)} className={`${SEGMENT} ${shown?.currency === c.currency ? SELECTED : ''}`}>{c.currency.toUpperCase()}</button>)}
        </div>
      )}
      {shown ? <Report c={shown} v={v} members={v.members.find((m) => m.currency === shown.currency)} /> : <p className="text-[15px] text-[#4A4E55]" data-revenue-empty>Nothing paid or refunded in this range.</p>}
      {!shown && v.members.map((m) => <Members key={m.currency} m={m} />)}
    </div>
  );
}
