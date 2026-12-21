'use client';

import { useState } from 'react';
import { Download, TrendingDown } from 'lucide-react';
import { useApiData } from '@/lib/net/useApiData';
import { loadFunnel } from '@/lib/admin/adminApi';
import { csvName, funnelCsv, gapWords, pct, planName, SOURCES, WINDOWS, type Funnel, type FunnelStep } from '@/lib/admin/funnelView';
import { LoadFailed } from '../states/LoadFailed';
import { RowsSkeleton } from '../states/Skeleton';
import { Segments } from '../Segments';
import { BTN_SECONDARY, FOCUS } from '../ui';

/**
 * The 14-day trial funnel (admin console, tab "Trial funnel"; tracker
 * grow-funnel-analytics). Pattern: Mixpanel / Amplitude funnels (one bar per
 * step against the sign-ups, conversion from the step before and the median
 * time between steps on each row), PostHog's "biggest drop-off" callout so
 * the owner sees where to work first, Amplitude's weekly cohort grid with
 * shaded cells, and Stripe's dashboard header: one filter row, Export on the
 * right. Never blocks; numbers only, no account names.
 */

const TH = 'px-3 py-2 font-medium';

function Tile({ label, value, sub, testId }: { label: string; value: string; sub: string; testId: string }) {
  return (
    <div className="rounded-[14px] border-[1.5px] border-black bg-white p-3" data-testid={testId}>
      <p className="text-[12px] font-medium text-[#4A4E55]">{label}</p>
      <p className="mt-1 font-tape-display text-[26px] font-semibold tabular-nums leading-none">{value}</p>
      <p className="mt-1 text-[12px] text-[#4A4E55]">{sub}</p>
    </div>
  );
}

function StepRow({ step, index, drop }: { step: FunnelStep; index: number; drop: boolean }) {
  const [tip, setTip] = useState(false);
  const detail = index === 0 ? 'every account in this window' : `${pct(step.fromPrev)} of the step before · median ${gapWords(step.medianHoursFromPrev)} after it`;
  return (
    <li className="relative grid grid-cols-[minmax(0,180px)_minmax(0,1fr)] items-center gap-3 sm:grid-cols-[220px_minmax(0,1fr)_200px]" data-testid={`funnel-step-${step.id}`}
      onMouseEnter={() => setTip(true)} onMouseLeave={() => setTip(false)}>
      <span className="truncate text-[13px] font-medium">{step.label}</span>
      <button type="button" aria-label={`${step.label}: ${step.reached} accounts, ${pct(step.share)} of sign-ups, ${detail}`} onFocus={() => setTip(true)} onBlur={() => setTip(false)}
        className={`relative h-6 w-full rounded-[4px] bg-[#F6F7F8] ${FOCUS}`}>
        <span className="absolute inset-y-0 left-0 rounded-[4px] bg-black" style={{ width: `${Math.max(step.share * 100, step.reached ? 0.8 : 0)}%` }} />
      </button>
      <span className="col-span-2 text-[12px] tabular-nums text-[#4A4E55] sm:col-span-1">
        <b className="text-black">{step.reached}</b> · {pct(step.share)}{index > 0 ? ` · ${pct(step.fromPrev)} from before` : ''}
        {drop ? <span className="ml-1.5 inline-flex items-center gap-1 font-medium text-[#C42A14]"><TrendingDown size={13} aria-hidden />Biggest drop</span> : null}
      </span>
      {tip ? (
        <span role="tooltip" className="pointer-events-none absolute left-[230px] top-7 z-10 hidden rounded-[10px] border-[1.5px] border-black bg-white px-2.5 py-1.5 text-[12px] shadow-[0_3px_0_0_#000] sm:block">
          {step.reached} accounts · {pct(step.share)} of sign-ups<br />{detail}
        </span>
      ) : null}
    </li>
  );
}

function Steps({ f }: { f: Funnel }) {
  return (
    <section className="rounded-[14px] border-[1.5px] border-black bg-white p-4" aria-labelledby="funnel-steps">
      <h2 id="funnel-steps" className="text-[15px] font-semibold">Steps, as a share of sign-ups</h2>
      <ol className="mt-3 space-y-2.5">{f.steps.map((s, i) => <StepRow key={s.id} step={s} index={i} drop={f.topDrop?.id === s.id} />)}</ol>
    </section>
  );
}

function Plans({ f }: { f: Funnel }) {
  return (
    <section className="overflow-x-auto rounded-[14px] border-[1.5px] border-black bg-white" aria-labelledby="funnel-plans" data-testid="funnel-plans">
      <h2 id="funnel-plans" className="px-3 pt-3 text-[15px] font-semibold">Trial to paid, by plan</h2>
      <p className="px-3 text-[12px] text-[#4A4E55]">Out of the {f.plans.trialsEnded} trials that ended or paid in this window.</p>
      <table className="mt-2 w-full text-left text-[13px]">
        <thead className="bg-[#F6F7F8] text-[#4A4E55]"><tr><th className={TH}>Plan</th><th className={TH}>Paid</th><th className={TH}>Rate</th></tr></thead>
        <tbody className="divide-y divide-[#E3E5E8]">
          {f.plans.byPlan.map((p) => <tr key={p.plan}><td className="px-3 py-1.5">{planName(p.plan)}</td><td className="px-3 py-1.5 tabular-nums">{p.paid}</td><td className="px-3 py-1.5 tabular-nums">{pct(p.rate)}</td></tr>)}
          <tr className="font-medium"><td className="px-3 py-1.5">Any plan</td><td className="px-3 py-1.5 tabular-nums">{f.plans.paid}</td><td className="px-3 py-1.5 tabular-nums">{pct(f.plans.rate)}</td></tr>
        </tbody>
      </table>
    </section>
  );
}

/** One cohort cell: the share as text, with a grey shade that deepens with it (one hue, light to dark). */
function Share({ n, of }: { n: number; of: number }) {
  const share = of ? n / of : 0;
  return <td className="px-2 py-1.5 text-center tabular-nums" style={{ background: `rgba(0,0,0,${(share * 0.28).toFixed(3)})` }} title={`${n} of ${of}`}>{pct(share)}</td>;
}

function Cohorts({ f }: { f: Funnel }) {
  const steps = f.steps.slice(1);
  return (
    <section className="overflow-x-auto rounded-[14px] border-[1.5px] border-black bg-white" aria-labelledby="funnel-cohorts" data-testid="funnel-cohorts">
      <h2 id="funnel-cohorts" className="px-3 pt-3 text-[15px] font-semibold">Weekly cohorts</h2>
      <p className="px-3 text-[12px] text-[#4A4E55]">Accounts by the week they signed up (Monday, UTC), and the share that reached each step so far.</p>
      <table className="mt-2 w-full min-w-[860px] text-left text-[12px]">
        <thead className="bg-[#F6F7F8] text-[#4A4E55]">
          <tr><th className={TH}>Week of</th><th className={TH}>Sign-ups</th>{steps.map((s) => <th key={s.id} className="px-2 py-2 text-center font-medium">{s.label}</th>)}<th className="px-2 py-2 text-center font-medium">Read-only</th></tr>
        </thead>
        <tbody className="divide-y divide-[#E3E5E8]">
          {f.cohorts.map((c) => (
            <tr key={c.week}>
              <td className="whitespace-nowrap px-3 py-1.5 tabular-nums">{c.week}</td>
              <td className="px-3 py-1.5 tabular-nums">{c.signups}</td>
              {steps.map((s) => <Share key={s.id} n={c.reached[s.id] ?? 0} of={c.signups} />)}
              <Share n={c.readOnly} of={c.signups} />
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

function saveCsv(f: Funnel): void {
  const url = URL.createObjectURL(new Blob([funnelCsv(f)], { type: 'text/csv;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = csvName(f, new Date().toISOString().slice(0, 10));
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function Report({ f }: { f: Funnel }) {
  if (!f.total) return <p className="rounded-[14px] border-[1.5px] border-black bg-white p-4 text-[14px] text-[#4A4E55]" data-testid="funnel-empty">No sign-ups in this window yet. Accounts are counted from when they sign up.</p>;
  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Tile testId="funnel-signups" label="Sign-ups" value={String(f.total)} sub={`last ${f.weeks} weeks`} />
        <Tile testId="funnel-paid" label="Trial to paid" value={pct(f.plans.rate)} sub={`${f.plans.paid} of ${f.plans.trialsEnded} ended trials`} />
        <Tile testId="funnel-drop" label="Biggest drop" value={f.topDrop ? pct(1 - f.topDrop.fromPrev) : 'none'} sub={f.topDrop ? `lost before "${f.topDrop.label}"` : 'not enough data'} />
        <Tile testId="funnel-readonly" label="Read-only" value={String(f.readOnly.count)} sub={`${pct(f.readOnly.share)} of sign-ups`} />
      </div>
      <Steps f={f} />
      <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_320px]"><Cohorts f={f} /><Plans f={f} /></div>
    </div>
  );
}

export function FunnelPane() {
  const [weeks, setWeeks] = useState<number>(12);
  const [via, setVia] = useState<string>('all');
  const pick = via === 'all' ? null : via;
  const { data, error, retry } = useApiData(`admin-funnel:${weeks}:${via}`, () => loadFunnel(weeks, pick));
  const count = (id: string) => (data ? data.sources[id] ?? 0 : null);
  const sourceOptions = [{ id: 'all', label: 'All sources' }, ...SOURCES.map((s) => ({ id: s.id, label: count(s.id) === null ? s.label : `${s.label} (${count(s.id)})` }))];
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <div className="w-full sm:w-[240px]"><Segments label="Window" value={weeks} options={WINDOWS.map((w) => ({ id: w, label: `${w} weeks` }))} onPick={setWeeks} testId="funnel-window" /></div>
        <div className="w-full lg:w-[640px]"><Segments label="Sign-up source" value={via} options={sourceOptions} onPick={setVia} testId="funnel-source" /></div>
        <button type="button" className={`${BTN_SECONDARY} ml-auto`} disabled={!data?.total} onClick={() => data && saveCsv(data)} data-testid="funnel-csv"><Download size={15} aria-hidden />Export CSV</button>
      </div>
      {error && !data ? <LoadFailed error={error} what="the funnel" onRetry={retry} /> : !data ? <RowsSkeleton label="Loading the funnel" /> : <Report f={data} />}
      <p className="text-[12px] text-[#6B6F76]">Counts accounts made since the funnel started recording, except guests and people who turned off Share product usage. Day 7 means any activity on trial days 7 to 13.</p>
    </div>
  );
}
