'use client';

import { useState } from 'react';
import { BTN_PRIMARY_SM, BTN_SECONDARY, SEGMENT, SEGMENTED } from '../../ui';
import { type BillingSummary, type Interval, type PaidPlanId, type PlanInfo } from './billingApi';

/**
 * Plan cards with a Monthly / Yearly switch (Linear's and Notion's upgrade
 * pages: the plans side by side, one button per card, the current one marked
 * and not clickable). The button says what it does: Upgrade, Switch, or
 * nothing when it is your plan. Payments not set up: buttons are greyed out
 * and the page says why once, above the cards. Numbers come from the
 * server's plans.ts; a yearly price is not in plans.ts, so the yearly view
 * says it is shown at checkout instead of inventing a discount.
 */

const storage = (gb: number) => (gb >= 1000 ? `${gb / 1000} TB` : `${gb} GB`);

function actionLabel(p: PlanInfo, currentPrice: number, live: boolean): string {
  if (!live) return 'Choose';
  return p.price > currentPrice ? 'Upgrade' : 'Switch';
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
  const current = plans.find((p) => p.id === billing.effectivePlan) ?? plans[0];
  return (
    <div className="space-y-4 p-4">
      <div role="radiogroup" aria-label="Billing period" className={`${SEGMENTED} w-fit`}>
        {(['month', 'year'] as const).map((i) => (
          <button key={i} type="button" role="radio" aria-checked={interval === i} className={SEGMENT} onClick={() => setPeriod(i)}>
            {i === 'month' ? 'Monthly' : 'Yearly'}
          </button>
        ))}
      </div>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {plans.map((p) => {
          const yours = p.id === billing.effectivePlan && (p.id === 'free' || !live || sub?.interval === interval);
          const paid = p.id !== 'free';
          const offered = paid && billing.offered[p.id as PaidPlanId]?.includes(interval);
          const key = `${p.id}-${interval}`;
          return (
            <div key={p.id} className={`flex flex-col rounded-[16px] border-[1.5px] p-4 ${p.id === billing.effectivePlan ? 'border-black bg-[#F6F7F8]' : 'border-[#E3E5E8]'}`}>
              <p className="flex items-center justify-between gap-2 text-[15px] font-semibold">{p.name}{p.id === billing.effectivePlan && <span className="rounded-full bg-[#C7F000] px-2 py-0.5 text-[11px]">Yours</span>}</p>
              {paid && interval === 'year'
                ? <p className="mt-1 text-[15px] font-semibold">Yearly price shown at checkout<span className="block text-[13px] font-normal text-[#6B6F76]">${p.price} / month billed monthly</span></p>
                : <p className="mt-1 text-[22px] font-semibold tabular-nums">${p.price}<span className="text-[13px] font-normal text-[#6B6F76]"> / month</span></p>}
              <ul className="mt-3 flex-1 space-y-1 text-[14px] text-[#4A4E55]">
                <li>{p.aiHours} AI hours</li>
                <li>{p.streamHours} streaming hours</li>
                <li>{storage(p.storageGb)} storage</li>
                {p.members !== undefined && <li>{p.members === 1 ? '1 teammate' : `${p.members} teammates`}</li>}
              </ul>
              <div className="mt-4">
                {yours ? <p className="text-[13px] text-[#4A4E55]">Your plan</p>
                  : !paid ? <p className="text-[13px] text-[#4A4E55]">{live ? 'Cancel your plan above' : 'Always free'}</p>
                  : (
                    <button type="button" disabled={!offered || busy !== null} onClick={() => onChoose(p.id as PaidPlanId, interval)}
                      className={p.price > current.price ? BTN_PRIMARY_SM : BTN_SECONDARY} aria-busy={busy === key}>
                      {busy === key ? 'Opening…' : actionLabel(p, current.price, live)}
                    </button>
                  )}
                {paid && !offered && billing.configured && <p className="mt-1 text-[12px] text-[#6B6F76]">Not offered {interval === 'year' ? 'yearly' : 'monthly'} yet</p>}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
