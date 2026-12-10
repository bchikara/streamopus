'use client';

import Link from 'next/link';
import { Check, Minus, Plus } from 'lucide-react';
import { tapeFontVars } from './fonts';
import { NoTrainingBand } from './settings/NoTrainingNote';
import { SiteFooter, SiteNav } from './SiteChrome';
import { useApiData } from '@/lib/net/useApiData';
import { cardOf, type CardView } from '@/lib/billing/pricingView';
import { loadPublicPlans, type PublicPlans } from './settings/billing/billingApi';
import { LoadFailed } from './states/LoadFailed';
import { LinesSkeleton } from './states/Skeleton';

/**
 * Pricing in the landing's language. Every number and limit comes from the
 * server (GET /api/billing/plans, which is backend config/plans.ts), the same
 * source the limits are applied from, so the page and the product can never
 * disagree (lib/billing/__checks__/pricing-view.check.mjs). A trial is shown
 * only when the server has one; yearly prices are shown at checkout, never
 * guessed here. Basecamp's pricing: plain, the way out stated next to the way in.
 *
 * Pattern (Linear / Riverside pricing): the recommended plan marked by colour
 * rather than size, each card listing what the plan includes.
 */

const FOCUS = 'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-black';

function faqFor(d: PublicPlans | null): Array<{ q: string; a: React.ReactNode }> {
  const out: Array<{ q: string; a: React.ReactNode }> = [
    { q: 'Can I cancel anytime?', a: 'Yes, in one step from Settings, Plan & billing. There is no chat to get through. Your plan keeps working until the end of the period you paid for and you are not charged again. You can reactivate with one click until then.' },
    { q: 'Will you tell me before you charge me?', a: 'Yes. We email you before every renewal with the amount and the date: 7 days ahead for yearly plans and 3 days ahead for monthly ones.' },
    { q: 'What happens to my work if I stop paying?', a: 'It stays. Your account moves to Free and keeps everything you made; a lower plan can stop new uploads past its storage, but it never deletes what you have. You can download all of it at any time.' },
    { q: 'How is AI use counted?', a: 'Each plan includes AI hours a month. Only results you receive count: a run that fails or comes back unusable is never counted. Going over never adds a charge; new AI work waits until the month resets or you move up a plan.' },
    { q: 'Do you offer refunds?', a: <>See the <Link href="/refunds" className="underline underline-offset-2">refund policy</Link>. A person reads every request.</> },
  ];
  if (d && d.trialDays > 0) out.unshift({ q: 'How does the free trial work?', a: `Paid plans start with a ${d.trialDays}-day free trial. We email you 3 days before it ends, and you can cancel before then without paying anything.` });
  return out;
}

export function PricingPage() {
  const q = useApiData<PublicPlans>('public-plans', loadPublicPlans);
  const d = q.data ?? null;
  const yearly = Boolean(d && Object.values(d.offered).some((list) => list.includes('year')));
  return (
    <main className={`${tapeFontVars} min-h-screen overflow-x-clip bg-white font-tape text-black antialiased`}>
      <SiteNav />
      <section className="mx-auto max-w-[1280px] px-5 pb-24 pt-12 sm:px-8 sm:pt-20" aria-labelledby="pricing-title">
        <div className="grid gap-8 lg:grid-cols-[minmax(0,7fr)_minmax(0,5fr)] lg:items-end lg:gap-16">
          <h1 id="pricing-title" className="font-tape-display text-[clamp(2.4rem,5vw,4.4rem)] font-medium leading-[1] tracking-[-0.03em] [text-wrap:balance]">
            One subscription instead of eight.
          </h1>
          <p className="max-w-[44ch] text-[18px] leading-relaxed text-[#4A4E55] lg:pb-2">
            Recording, streaming, editing, clipping and posting in one place. Start free, and upgrade when
            you need more hours, more storage or more people.
          </p>
        </div>
        {!d && q.error && <div className="mt-14"><LoadFailed error={q.error} what="the plans" onRetry={q.retry} /></div>}
        {!d && !q.error && <div className="mt-14 rounded-[22px] border border-[#E3E5E8] p-6"><LinesSkeleton label="Loading the plans" lines={6} /></div>}
        {d && (
          <ul className="mt-14 grid gap-4 md:grid-cols-2 xl:grid-cols-4" data-testid="pricing-plans">
            {d.plans.map((p) => <PlanCard key={p.id} card={cardOf(p, d.trialDays, yearly)} />)}
          </ul>
        )}
        <p className="mt-8 text-[15px] text-[#6B6F76]">
          Prices in US dollars; tax is added at checkout where it applies.{d && !d.configured ? ' Paid plans open soon; these are their prices and limits.' : ''} Cancel anytime, and we remind you before every renewal.
        </p>
      </section>
      <NoTrainingBand />
      <Faq items={faqFor(d)} />
      <SiteFooter />
    </main>
  );
}

function PlanCard({ card }: { card: CardView }) {
  const featured = card.featured;
  return (
    <li className={`flex flex-col rounded-[22px] border p-6 ${featured ? 'border-2 border-black bg-[#C7F000]' : 'border-[#E3E5E8] bg-white'}`} data-plan={card.id}>
      <p className="text-[20px] font-semibold">{card.name}</p>
      <p className={`mt-1 min-h-[2.6em] text-[15px] leading-snug ${featured ? 'text-black/75' : 'text-[#4A4E55]'}`}>{card.pitch}</p>
      <p className="mt-6 flex items-baseline gap-1.5">
        <span className="font-tape-display text-[48px] font-medium leading-none tracking-[-0.03em] tabular-nums" data-testid="plan-price">{card.price}</span>
        {card.paid && <span className={featured ? 'text-black/75' : 'text-[#6B6F76]'}>/mo</span>}
      </p>
      <p className={`mt-1.5 text-[14px] ${featured ? 'text-black/75' : 'text-[#6B6F76]'}`}>{card.note}</p>
      <Link
        href={card.href}
        className={`mt-6 rounded-full px-5 py-3 text-center text-[15px] font-medium transition-colors ${FOCUS} ${featured ? 'bg-black text-white hover:bg-[#2a2a2a]' : 'border-[1.5px] border-black hover:bg-black hover:text-white'}`}
      >
        {card.cta}
      </Link>
      <div className={`mt-6 border-t pt-5 ${featured ? 'border-black/15' : 'border-[#E3E5E8]'}`}>
        <ul className="space-y-2.5 text-[15px] leading-snug">
          {card.features.map((f) => (
            <li key={f} className="flex gap-2.5">
              <span className={`mt-[3px] grid h-[18px] w-[18px] shrink-0 place-items-center rounded-full ${featured ? 'bg-black text-[#C7F000]' : 'bg-[#C7F000] text-black'}`}>
                <Check size={11} strokeWidth={3} />
              </span>
              {f}
            </li>
          ))}
          {card.limits.map((f) => (
            <li key={f} className="flex gap-2.5 text-[#6B6F76]">
              <span className="mt-[3px] grid h-[18px] w-[18px] shrink-0 place-items-center rounded-full bg-[#EEF0F2]">
                <Minus size={11} strokeWidth={3} />
              </span>
              {f}
            </li>
          ))}
        </ul>
      </div>
    </li>
  );
}

function Faq({ items }: { items: Array<{ q: string; a: React.ReactNode }> }) {
  return (
    <section className="border-t border-[#E3E5E8]" aria-labelledby="faq-title">
      <div className="mx-auto grid max-w-[1280px] gap-10 px-5 py-24 sm:px-8 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] lg:gap-20">
        <h2 id="faq-title" className="font-tape-display text-[clamp(2rem,3.6vw,3rem)] font-medium leading-[1.02] tracking-[-0.025em]">
          Questions about paying.
        </h2>
        <div className="divide-y divide-[#E3E5E8] border-y border-[#E3E5E8]">
          {items.map(({ q, a }, i) => (
            <details key={q} className="group" open={i === 0}>
              <summary className={`flex cursor-pointer list-none items-center justify-between gap-6 py-5 text-[18px] font-medium [&::-webkit-details-marker]:hidden ${FOCUS}`}>
                {q}
                <Plus size={20} className="shrink-0 transition-transform group-open:rotate-45" />
              </summary>
              <p className="max-w-[60ch] pb-6 text-[16px] leading-relaxed text-[#4A4E55]">{a}</p>
            </details>
          ))}
        </div>
      </div>
    </section>
  );
}
