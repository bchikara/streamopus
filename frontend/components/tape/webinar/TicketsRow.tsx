'use client';

import Link from 'next/link';
import { useApiData } from '@/lib/net/useApiData';
import { INPUT, SEGMENT, SEGMENTED } from '../ui';
import type { RefundPolicy, TicketSettings } from './api';
import { loadPayouts, money, type PayoutStatus } from './ticketApi';
import { comingSoonLine } from '@/lib/availability';

/**
 * Free or paid, on the registration settings (Luma's ticket editor, Crowdcast's
 * "Paid" toggle): one Free / Paid choice; Paid opens price, currency, refund
 * rule and "sell the replay after the show". Selling needs the host's Stripe
 * connected first, so with no payout account the Paid side shows one line
 * that links to Settings > Get paid instead of a form that cannot work. What
 * the buyer pays and what reaches the host are shown before saving.
 */

export interface TicketsDraft { ticketsOn: boolean; price: string; currency: string; refundPolicy: RefundPolicy; replaySales: boolean }

const CURRENCIES = ['usd', 'eur', 'gbp', 'cad', 'aud'];
const POLICIES: Array<{ id: RefundPolicy; label: string }> = [
  { id: 'ask', label: 'Buyers ask me, I decide' },
  { id: 'until-start', label: 'Full refund until the event starts' },
  { id: 'none', label: 'No refunds (unless I cancel)' },
];

export const ticketsDraftOf = (t: TicketSettings | undefined): TicketsDraft => ({
  ticketsOn: t?.enabled ?? false, price: ((t?.price ?? 1000) / 100).toFixed(2), currency: t?.currency ?? 'usd', refundPolicy: t?.refundPolicy ?? 'ask', replaySales: t?.replaySales ?? false,
});

/** The tickets part of the save. Off sends only "off", so a half-typed price never blocks saving the rest. */
export function ticketsPatchOf(d: TicketsDraft): { tickets: Record<string, unknown> } {
  if (!d.ticketsOn) return { tickets: { enabled: false } };
  return { tickets: { enabled: true, price: Math.round(Number(d.price) * 100), currency: d.currency, refundPolicy: d.refundPolicy, replaySales: d.replaySales } };
}

function NeedsPayouts({ p }: { p: PayoutStatus }) {
  const line = !p.setUp ? comingSoonLine('Selling tickets')
    : !p.connected ? 'Connect Stripe first, so ticket money goes straight to you.'
      : 'Finish your Stripe setup to start selling. You can set the price now.';
  return (
    <p className="text-[14px] text-[#4A4E55]">
      {line} {p.setUp && <Link href="/dashboard/settings?s=payouts" className="font-medium text-black underline underline-offset-2">Settings &gt; Get paid</Link>}
    </p>
  );
}

function Breakdown({ d, fee }: { d: TicketsDraft; fee: number }) {
  const cents = Math.round(Number(d.price) * 100);
  if (!(cents >= 100)) return <p className="text-[14px] text-[#C42A14]">Set a price of at least 1.00.</p>;
  const cut = Math.round((cents * fee) / 100);
  return <p className="text-[14px] text-[#4A4E55]">Buyers pay {money(cents, d.currency)}. Cue keeps {fee}% ({money(cut, d.currency)}); Stripe&apos;s card fee also comes out of your payout.</p>;
}

export function TicketsRow({ d, set }: { d: TicketsDraft; set: (p: Partial<TicketsDraft>) => void }) {
  const { data: payouts } = useApiData<PayoutStatus>('payouts', () => loadPayouts());
  const canSell = Boolean(payouts?.connected && payouts.setUp);
  // Selling not turned on for this Cue: Paid cannot be picked (the save would be refused and take the rest of the settings with it).
  const soon = Boolean(payouts && !payouts.setUp && !d.ticketsOn);
  return (
    <div className="space-y-3 p-4 sm:p-5">
      <p className="text-[15px] font-semibold">Tickets</p>
      <div role="radiogroup" aria-label="Free or paid" className={`${SEGMENTED} w-fit`}>
        <button type="button" role="radio" aria-checked={!d.ticketsOn} onClick={() => set({ ticketsOn: false })} className={SEGMENT}>Free</button>
        <button type="button" role="radio" aria-checked={d.ticketsOn} disabled={soon} onClick={() => set({ ticketsOn: true })} className={`${SEGMENT} disabled:cursor-not-allowed disabled:opacity-50`}>Paid</button>
      </div>
      {(soon || (d.ticketsOn && payouts && !payouts.ready)) && payouts && <NeedsPayouts p={payouts} />}
      {d.ticketsOn && canSell && (
        <>
          <div className="flex flex-wrap items-end gap-3">
            <label className="block text-[14px]"><span className="mb-1 block text-[#4A4E55]">Price</span>
              <input type="number" min={1} step="0.01" inputMode="decimal" aria-label="Ticket price" value={d.price} onChange={(e) => set({ price: e.target.value })} className={`${INPUT} max-w-[140px]`} />
            </label>
            <label className="block text-[14px]"><span className="mb-1 block text-[#4A4E55]">Currency</span>
              <select aria-label="Currency" value={d.currency} onChange={(e) => set({ currency: e.target.value })} className={`${INPUT} max-w-[120px]`}>
                {CURRENCIES.map((c) => <option key={c} value={c}>{c.toUpperCase()}</option>)}
              </select>
            </label>
            <label className="block text-[14px]"><span className="mb-1 block text-[#4A4E55]">Refunds</span>
              <select aria-label="Refund rule" value={d.refundPolicy} onChange={(e) => set({ refundPolicy: e.target.value as RefundPolicy })} className={`${INPUT} max-w-[300px]`}>
                {POLICIES.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
              </select>
            </label>
          </div>
          <Breakdown d={d} fee={payouts?.feePercent ?? 5} />
          <label className="flex items-center gap-2 text-[14px]"><input type="checkbox" checked={d.replaySales} onChange={(e) => set({ replaySales: e.target.checked })} className="h-4 w-4 accent-black" /> Keep selling the replay after the show (same price, while the replay is available)</label>
          <p className="text-[13px] text-[#6B6F76]">The refund rule is shown to buyers. You refund from the registrant list or your Stripe Dashboard; a refund ends that person&apos;s access.</p>
        </>
      )}
    </div>
  );
}
