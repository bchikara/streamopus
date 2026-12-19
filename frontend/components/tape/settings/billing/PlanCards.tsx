'use client';

import { useState } from 'react';
import { Check } from 'lucide-react';
import { featuresOf } from '@/lib/billing/pricingView';
import { BTN_PRIMARY_SM, BTN_SECONDARY, SEGMENT, SEGMENTED } from '../../ui';
import { type BillingSummary, type Interval, type PaidPlanId, type PlanInfo } from './billingApi';

/**
 * The three paid plans with a Monthly / Yearly switch (Linear's and Notion's
 * upgrade pages: the plans side by side, one button per card, the current one
 * marked and not clickable; Riverside's and Descript's yearly price shown per
 * month). There is no free card: the trial and read-only states are not
 * sold. The button says what it does: Choose on the trial or read-only,
 * Upgrade or Switch on a paid plan. Payments not set up: buttons are greyed
 * out and the page says why once, above the cards. Every number comes from
 * the server's plans.ts.
 */

function actionLabel(p: PlanInfo, currentPrice: number, live: boolean): string {
  if (!live) return `Choose ${p.name}`;
  return p.price > currentPrice ? 'Upgrade' : 'Switch';
}

function PriceLine({ p, interval }: { p: PlanInfo; interval: Interval }) {
  if (interval === 'year' && p.yearlyMonthly) {
    return (
      <p className="mt-1 text-[22px] font-semibold tabular-nums">${p.yearlyMonthly}<span className="text-[13px] font-normal text-[#6B6F76]"> / month, billed yearly</span>
        <span className="block text-[13px] font-normal text-[#6B6F76]">${p.price} / month billed monthly</span>
      </p>
    );
  }
  return <p className="mt-1 text-[22px] font-semibold tabular-nums">${p.price}<span className="text-[13px] font-normal text-[#6B6F76]"> / month</span></p>;
}

interface CardsProps {
  plans: PlanInfo[];
  billing: BillingSummary;
  busy: string | null;
  onChoose: (plan: PaidPlanId, interval: Interval) => void;
}

export function PlanCards({ plans, billing, busy, onChoose }: CardsProps) {
  const sub = billing.subscription;
  const live = sub?.status === 'active' || sub?.status === 'trialing' || sub?.status === 'past_due';
  const [interval, setPeriod] = useState<Interval>(sub?.interval ?? 'month');
  const current = plans.find((p) => p.id === billing.effectivePlan);
  const currentPrice = current?.price ?? 0;
  const paid = plans.filter((p) => p.price > 0);
  return (
    <div className="space-y-4 p-4" data-testid="plan-cards">
      <div role="radiogroup" aria-label="Billing period" className={`${SEGMENTED} w-fit`}>
        {(['month', 'year'] as const).map((i) => (
          <button key={i} type="button" role="radio" aria-checked={interval === i} className={SEGMENT} onClick={() => setPeriod(i)}>
            {i === 'month' ? 'Monthly' : 'Yearly'}
          </button>
        ))}
      </div>
      <div className="grid gap-3 md:grid-cols-3">
        {paid.map((p) => {
          const mine = p.id === billing.effectivePlan;
          const yours = mine && (!live || sub?.interval === interval);
          const offered = billing.offered[p.id as PaidPlanId]?.includes(interval);
          const key = `${p.id}-${interval}`;
          return (
            <div key={p.id} data-plan={p.id} className={`flex flex-col rounded-[16px] border-[1.5px] p-4 ${mine ? 'border-black bg-[#F6F7F8]' : 'border-[#E3E5E8]'}`}>
              <p className="flex items-center justify-between gap-2 text-[15px] font-semibold">{p.name}{mine && <span className="rounded-full bg-[#C7F000] px-2 py-0.5 text-[11px]">Yours</span>}</p>
              <PriceLine p={p} interval={interval} />
              <ul className="mt-3 flex-1 space-y-1.5 text-[14px] text-[#4A4E55]">
                {featuresOf(p).map((f) => (
                  <li key={f} className="flex gap-2"><Check size={14} strokeWidth={3} className="mt-[3px] shrink-0 text-black" aria-hidden="true" />{f}</li>
                ))}
              </ul>
              <div className="mt-4">
                {yours ? <p className="text-[13px] text-[#4A4E55]">Your plan</p> : (
                  <button type="button" disabled={!offered || busy !== null} onClick={() => onChoose(p.id as PaidPlanId, interval)}
                    className={p.price > currentPrice ? BTN_PRIMARY_SM : BTN_SECONDARY} aria-busy={busy === key}>
                    {busy === key ? 'Opening…' : actionLabel(p, currentPrice, live)}
                  </button>
                )}
                {!offered && billing.configured && <p className="mt-1 text-[12px] text-[#6B6F76]">Not offered {interval === 'year' ? 'yearly' : 'monthly'} yet</p>}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
