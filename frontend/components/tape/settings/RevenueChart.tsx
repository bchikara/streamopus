'use client';

import { useState } from 'react';
import { money } from '@/lib/money/api';
import type { CurrencyReport, MonthTotals, RevenueSource } from '@/lib/money/products';

/**
 * Revenue over time, one currency at a time (Settings > Revenue).
 *
 * Pattern: YouTube Studio's Revenue tab and Stripe's gross-volume chart (one
 * bar per month, exact amounts on hover, the currency picked above, never
 * converted), Patreon's earnings page (refunds shown against the month they
 * happened in), with the breakdown stacked by source like YouTube's
 * "revenue sources". Net is what the creator keeps, so a month where refunds
 * beat sales goes below the zero line instead of being hidden. Nothing is
 * drawn that was not paid: a range with no money says so in words.
 *
 * Marks follow the dataviz rules: categorical hues in a fixed order per
 * source (validated: adjacent CVD dE >= 11.8 on white), 24px bars with a 2px
 * gap between segments and a 4px rounded data end, a hairline zero line,
 * legend always shown, hover/focus tooltip per month, and the same numbers
 * as a table under "Month by month" (the lighter hues sit under 3:1 on
 * white, so the table is the relief).
 */

export const SOURCE_ORDER: RevenueSource[] = ['tickets', 'tips', 'memberships', 'products'];
export const SOURCE_NAME: Record<RevenueSource, string> = { tickets: 'Tickets and replays', tips: 'Tips', memberships: 'Memberships', products: 'Products' };
const SOURCE_COLOUR: Record<RevenueSource, string> = { tickets: '#257de0', tips: '#f47230', memberships: '#00b894', products: '#f2a600' };
const PLOT_PX = 180;

const monthName = (m: string, opts: Intl.DateTimeFormatOptions) => new Date(`${m}-01T00:00:00Z`).toLocaleDateString(undefined, { ...opts, timeZone: 'UTC' });

/** A clean axis top: 1, 2 or 5 times a power of ten, at least the value. */
export function niceCeil(v: number): number {
  if (v <= 0) return 0;
  const p = 10 ** Math.floor(Math.log10(v));
  return ([1, 2, 5, 10].find((k) => k * p >= v) ?? 10) * p;
}

function axisMoney(cents: number, currency: string): string {
  const big = Math.abs(cents) >= 1_000_000;
  try {
    return new Intl.NumberFormat(undefined, { style: 'currency', currency: currency.toUpperCase(), maximumFractionDigits: 0, ...(big ? { notation: 'compact' } : {}) }).format(cents / 100);
  } catch { return money(cents, currency); }
}

interface Stack { pos: Array<{ s: RevenueSource; v: number }>; neg: Array<{ s: RevenueSource; v: number }>; up: number; down: number }

function stackOf(m: MonthTotals): Stack {
  const pos = SOURCE_ORDER.map((s) => ({ s, v: m.sources[s] ?? 0 })).filter((x) => x.v > 0);
  const neg = SOURCE_ORDER.map((s) => ({ s, v: -(m.sources[s] ?? 0) })).filter((x) => x.v > 0);
  return { pos, neg, up: pos.reduce((a, x) => a + x.v, 0), down: neg.reduce((a, x) => a + x.v, 0) };
}

function Legend() {
  return (
    <ul className="flex flex-wrap gap-x-4 gap-y-1 text-[13px] text-[#4A4E55]" aria-label="Sources" data-revenue-legend>
      {SOURCE_ORDER.map((s) => (
        <li key={s} className="flex items-center gap-1.5"><span aria-hidden className="h-2.5 w-2.5 rounded-[3px]" style={{ background: SOURCE_COLOUR[s] }} />{SOURCE_NAME[s]}</li>
      ))}
    </ul>
  );
}

function Tip({ m, cur, align }: { m: MonthTotals; cur: string; align: 'left' | 'center' | 'right' }) {
  const pos = align === 'left' ? 'left-0' : align === 'right' ? 'right-0' : 'left-1/2 -translate-x-1/2';
  return (
    <div role="tooltip" className={`pointer-events-none absolute bottom-full z-10 mb-2 w-[220px] rounded-[12px] border-[1.5px] border-black bg-white p-3 text-[13px] shadow-[0_4px_0_0_#000] ${pos}`} data-revenue-tip>
      <p className="font-semibold">{monthName(m.month, { month: 'long', year: 'numeric' })}</p>
      <ul className="mt-1.5 space-y-0.5">
        {SOURCE_ORDER.filter((s) => m.sources[s]).map((s) => (
          <li key={s} className="flex items-center justify-between gap-3"><span className="flex items-center gap-1.5"><span aria-hidden className="h-2 w-2 rounded-[2px]" style={{ background: SOURCE_COLOUR[s] }} />{SOURCE_NAME[s]}</span><span className="tabular-nums">{money(m.sources[s], cur)}</span></li>
        ))}
      </ul>
      <p className="mt-1.5 flex justify-between border-t border-[#E3E5E8] pt-1.5 font-semibold"><span>Net</span><span className="tabular-nums">{money(m.net, cur)}</span></p>
    </div>
  );
}

function Segments({ parts, scale, end }: { parts: Stack['pos']; scale: number; end: 'top' | 'bottom' }) {
  if (!parts.length) return null;
  const round = end === 'top' ? 'rounded-t-[4px]' : 'rounded-b-[4px]';
  const total = parts.reduce((a, p) => a + p.v, 0);
  // The stack is exactly its total tall; the 2px gaps come out of the segments, never added on top.
  return (
    <div className={`flex w-full gap-[2px] overflow-hidden ${round} ${end === 'top' ? 'flex-col-reverse' : 'flex-col'}`} style={{ height: Math.max(2, total * scale) }}>
      {parts.map((p) => <div key={p.s} data-revenue-segment={p.s} style={{ flex: `${p.v} 1 0`, minHeight: 1, background: SOURCE_COLOUR[p.s] }} />)}
    </div>
  );
}

function Column({ m, st, scale, zeroPx, cur, i, n, active, setActive }: {
  m: MonthTotals; st: Stack; scale: number; zeroPx: number; cur: string; i: number; n: number; active: number | null; setActive: (i: number | null) => void;
}) {
  const label = `${monthName(m.month, { month: 'long', year: 'numeric' })}: ${money(m.net, cur)} net. ${SOURCE_ORDER.filter((s) => m.sources[s]).map((s) => `${SOURCE_NAME[s]} ${money(m.sources[s], cur)}`).join(', ')}`;
  const align = i < 2 ? 'left' : i > n - 3 ? 'right' : 'center';
  return (
    <div
      role="listitem" tabIndex={0} aria-label={label} data-revenue-month={m.month}
      onMouseEnter={() => setActive(i)} onMouseLeave={() => setActive(null)} onFocus={() => setActive(i)} onBlur={() => setActive(null)}
      className={`relative h-full outline-none focus-visible:bg-[#F6F7F8] ${active === i ? 'bg-[#F6F7F8]' : ''} rounded-[6px]`}
    >
      <div className="absolute inset-x-0 flex justify-center" style={{ bottom: PLOT_PX - zeroPx + 1 }}><div className="w-full max-w-[24px]"><Segments parts={st.pos} scale={scale} end="top" /></div></div>
      <div className="absolute inset-x-0 flex justify-center" style={{ top: zeroPx + 1 }}><div className="w-full max-w-[24px]"><Segments parts={st.neg} scale={scale} end="bottom" /></div></div>
      {active === i && <Tip m={m} cur={cur} align={align} />}
    </div>
  );
}

function Plot({ c }: { c: CurrencyReport }) {
  const [active, setActive] = useState<number | null>(null);
  const stacks = c.byMonth.map(stackOf);
  const top = niceCeil(Math.max(0, ...stacks.map((s) => s.up)));
  const bottom = niceCeil(Math.max(0, ...stacks.map((s) => s.down)));
  const scale = PLOT_PX / (top + bottom || 1);
  const zeroPx = top * scale;
  // Fewer month names on a phone, so none is cut short.
  const every = Math.max(1, Math.ceil(c.byMonth.length / 8));
  const everyNarrow = Math.max(1, Math.ceil(c.byMonth.length / 4));
  const ticks = [{ v: top, y: 0 }, { v: 0, y: zeroPx }, ...(bottom ? [{ v: -bottom, y: PLOT_PX }] : [])].filter((t, k, all) => all.findIndex((x) => x.y === t.y) === k);
  return (
    <div className="flex gap-2">
      <div className="relative w-14 shrink-0 text-right text-[12px] tabular-nums text-[#4A4E55]" style={{ height: PLOT_PX }} aria-hidden>
        {ticks.map((t) => <span key={t.y} className="absolute right-0 -translate-y-1/2" style={{ top: t.y }}>{axisMoney(t.v, c.currency)}</span>)}
      </div>
      <div className="min-w-0 flex-1">
        <div className="relative" style={{ height: PLOT_PX }}>
          {ticks.map((t) => <div key={t.y} aria-hidden className={`absolute inset-x-0 h-px ${t.v === 0 ? 'bg-[#9EA3AA]' : 'bg-[#E3E5E8]'}`} style={{ top: t.y }} />)}
          <div role="list" aria-label={`Net by month, ${c.currency.toUpperCase()}`} className="absolute inset-0 grid gap-1" style={{ gridTemplateColumns: `repeat(${c.byMonth.length}, minmax(0, 1fr))` }}>
            {c.byMonth.map((m, i) => <Column key={m.month} m={m} st={stacks[i]} scale={scale} zeroPx={zeroPx} cur={c.currency} i={i} n={c.byMonth.length} active={active} setActive={setActive} />)}
          </div>
        </div>
        <div className="mt-1.5 grid gap-1 text-center text-[12px] text-[#4A4E55]" style={{ gridTemplateColumns: `repeat(${c.byMonth.length}, minmax(0, 1fr))` }} aria-hidden>
          {c.byMonth.map((m, i) => {
            const name = monthName(m.month, { month: 'short', ...(i === 0 || m.month.endsWith('-01') || (i === c.byMonth.length - 1 && c.byMonth.length > 12) ? { year: '2-digit' } : {}) });
            return <span key={m.month} className="whitespace-nowrap"><span className="sm:hidden">{i % everyNarrow === 0 ? name : ''}</span><span className="hidden sm:inline">{i % every === 0 ? name : ''}</span></span>;
          })}
        </div>
      </div>
    </div>
  );
}

function MonthTable({ c }: { c: CurrencyReport }) {
  return (
    <details className="group" data-revenue-month-table>
      <summary className="cursor-pointer text-[14px] font-medium underline-offset-2 hover:underline">Month by month</summary>
      <div className="mt-3 overflow-x-auto">
        <table className="w-full min-w-[560px] text-left text-[14px]">
          <thead className="text-[13px] text-[#4A4E55]"><tr><th className="py-2 pr-3 font-medium">Month</th>{SOURCE_ORDER.map((s) => <th key={s} className="px-3 py-2 text-right font-medium">{SOURCE_NAME[s]}</th>)}<th className="py-2 pl-3 text-right font-medium">Net</th></tr></thead>
          <tbody className="divide-y divide-[#E3E5E8]">
            {c.byMonth.map((m) => (
              <tr key={m.month}>
                <td className="py-2 pr-3">{monthName(m.month, { month: 'long', year: 'numeric' })}</td>
                {SOURCE_ORDER.map((s) => <td key={s} className="px-3 py-2 text-right tabular-nums">{money(m.sources[s] ?? 0, c.currency)}</td>)}
                <td className="py-2 pl-3 text-right font-semibold tabular-nums">{money(m.net, c.currency)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </details>
  );
}

export function RevenueChart({ c }: { c: CurrencyReport }) {
  const any = c.byMonth.some((m) => SOURCE_ORDER.some((s) => m.sources[s]));
  return (
    <section className="space-y-3" data-revenue-chart={c.currency}>
      <h3 className="text-[15px] font-semibold">Net by month</h3>
      <div className="space-y-4 rounded-[20px] border-[1.5px] border-[#E3E5E8] bg-white p-5">
        {any ? (
          <>
            <Legend />
            <Plot c={c} />
            <MonthTable c={c} />
          </>
        ) : (
          <p className="text-[14px] text-[#4A4E55]" data-revenue-chart-empty>Nothing paid or refunded in {c.currency.toUpperCase()} in these months.</p>
        )}
      </div>
    </section>
  );
}
