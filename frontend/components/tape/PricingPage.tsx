'use client';

import Link from 'next/link';
import { Check, Plus } from 'lucide-react';
import { tapeFontVars } from './fonts';
import { NoTrainingBand } from './settings/NoTrainingNote';
import { SiteFooter, SiteNav } from './SiteChrome';
import { useState } from 'react';
import { useUserProfile } from '@/contexts/UserProfileContext';
import { useApiData } from '@/lib/net/useApiData';
import { cardOf, trialSummary, type CardView } from '@/lib/billing/pricingView';
import { loadPublicPlans, type PublicPlans } from './settings/billing/billingApi';
import { LoadFailed } from './states/LoadFailed';
import { LinesSkeleton } from './states/Skeleton';
import { BTN_PRIMARY, BTN_SECONDARY, SEGMENT, SEGMENTED } from './ui';

/**
 * Pricing in the landing's language. Every number and limit comes from the
 * server (GET /api/billing/plans, which is backend config/plans.ts), the same
 * source the limits are applied from, so the page and the product can never
 * disagree (lib/billing/__checks__/pricing-view.check.mjs). Only paid plans are sold
 * (owner, 2026-12-19): the trial is stated once above the three paid cards.
 * Basecamp's pricing: plain, the way out stated next to the way in.
 *
 * Pattern (Riverside / Descript / Loom pricing): the trial is the call to
 * action on every card ("Start N-day free trial", no card), a Monthly /
 * Yearly switch shows the yearly price per month, the recommended plan is
 * marked by colour rather than size, and the FAQ answers what happens when
 * the trial ends before anyone has to ask.
 */

const FOCUS = 'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-black';

type FaqItems = Array<{ q: string; a: React.ReactNode }>;

function trialFaq(d: PublicPlans): FaqItems {
  if (d.trialDays <= 0) return [];
  const kept = d.keepDays > 0 ? `, and your files are kept for at least ${d.keepDays} days` : '';
  return [
    { q: 'How does the free trial work?', a: `${trialSummary(d.trial, d.trialDays) ?? ''} Every feature is on, autopilot and webinars included. We do not ask for a card, so the trial never turns into a charge by itself.` },
    { q: 'What happens when the trial ends?', a: `If you have not chosen a plan, your account becomes read-only. You can still sign in, watch and download everything you made${kept}. Recording, going live, exporting, publishing and AI work wait until you choose a plan, and then pick up where you left off.` },
  ];
}

function faqFor(d: PublicPlans | null): FaqItems {
  return [
    ...(d ? trialFaq(d) : []),
    { q: 'Do my guests need a plan?', a: 'No. Joining someone\'s show, call or meeting is always free and needs no account and no trial. Only the person who runs the show needs a plan.' },
    { q: 'Can I cancel anytime?', a: 'Yes, in one step from Settings, Plan & billing. There is no chat to get through. Your plan keeps working until the end of the period you paid for and you are not charged again. You can reactivate with one click until then.' },
    { q: 'Will you tell me before you charge me?', a: 'Yes. We email you before every renewal with the amount and the date: 7 days ahead for yearly plans and 3 days ahead for monthly ones.' },
    { q: 'What happens to my work if I stop paying?', a: 'It stays. Your account becomes read-only and keeps everything you made: you can watch and download all of it at any time. Choose a plan again and everything works as before.' },
    { q: 'How are hours counted?', a: 'Live hours are time streamed to platforms or a webinar audience. Recording hours are time Cue records and processes into transcripts, moments and clips. Only results you receive count. Going over never adds a charge; new work waits until the month resets or you move up a plan.' },
    { q: 'Do you offer refunds?', a: <>See the <Link href="/refunds" className="underline underline-offset-2">refund policy</Link>. A person reads every request.</> },
  ];
}

function PeriodSwitch({ yearly, setYearly }: { yearly: boolean; setYearly: (y: boolean) => void }) {
  return (
    <div role="radiogroup" aria-label="Billing period" className={`${SEGMENTED} w-fit`}>
      <button type="button" role="radio" aria-checked={!yearly} className={SEGMENT} onClick={() => setYearly(false)}>Monthly</button>
      <button type="button" role="radio" aria-checked={yearly} className={SEGMENT} onClick={() => setYearly(true)}>Yearly</button>
    </div>
  );
}

export function PricingPage() {
  const q = useApiData<PublicPlans>('public-plans', loadPublicPlans);
  const { user } = useUserProfile();
  const signedIn = Boolean(user) && user?.provider !== 'guest';
  const d = q.data ?? null;
  const [yearly, setYearly] = useState(false);
  const trial = d ? trialSummary(d.trial, d.trialDays) : null;
  return (
    <main id="main" className={`${tapeFontVars} min-h-screen overflow-x-clip bg-white font-tape text-black antialiased`}>
      <SiteNav />
      <section className="mx-auto max-w-[1280px] px-5 pb-24 pt-12 sm:px-8 sm:pt-20" aria-labelledby="pricing-title">
        <div className="grid gap-8 lg:grid-cols-[minmax(0,7fr)_minmax(0,5fr)] lg:items-end lg:gap-16">
          <h1 id="pricing-title" className="font-tape-display text-[clamp(2.4rem,5vw,4.4rem)] font-medium leading-[1] tracking-[-0.03em] [text-wrap:balance]">
            One subscription instead of eight.
          </h1>
          <p className="max-w-[44ch] text-[18px] leading-relaxed text-[#4A4E55] lg:pb-2">
            Recording, streaming, editing, clipping and posting in one place. Try all of it free first, with
            no card, then choose the plan that fits your show.
          </p>
        </div>
        {!d && q.error && <div className="mt-14"><LoadFailed error={q.error} what="the plans" onRetry={q.retry} /></div>}
        {!d && !q.error && <div className="mt-14 min-h-[560px] rounded-[22px] border border-[#E3E5E8] p-6"><LinesSkeleton label="Loading the plans" lines={6} /></div>}
        {d && (
          <>
            <div className="mt-14 flex flex-wrap items-center justify-between gap-4">
              {trial ? <p className="max-w-[70ch] text-[16px] leading-relaxed" data-testid="pricing-trial">{trial}</p> : <span />}
              <PeriodSwitch yearly={yearly} setYearly={setYearly} />
            </div>
            <ul className="mt-6 grid gap-4 md:grid-cols-3" data-testid="pricing-plans">
              {d.plans.map((p) => <PlanCard key={p.id} card={cardOf(p, { trialDays: d.trialDays, yearly, signedIn })} />)}
            </ul>
          </>
        )}
        <p className="mt-8 text-[15px] text-[#6B6F76]">
          Prices in US dollars; tax is added at checkout where it applies.{d && !d.configured ? ' Paid plans open soon; these are their prices and limits.' : ''} Guests who join your show never pay. Cancel anytime, and we remind you before every renewal.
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
    <li className={`flex flex-col rounded-[22px] border-2 border-black p-6 ${featured ? 'bg-[#C7F000] shadow-[0_4px_0_0_#000]' : 'bg-white'}`} data-plan={card.id}>
      <p className="text-[20px] font-semibold">{card.name}</p>
      <p className={`mt-1 min-h-[2.6em] text-[15px] leading-snug ${featured ? 'text-black/75' : 'text-[#4A4E55]'}`}>{card.pitch}</p>
      <p className="mt-6 flex items-baseline gap-1.5">
        <span className="font-tape-display text-[48px] font-medium leading-none tracking-[-0.03em] tabular-nums" data-testid="plan-price">{card.price}</span>
        <span className={featured ? 'text-black/75' : 'text-[#6B6F76]'}>/mo</span>
      </p>
      <p className={`mt-1.5 text-[14px] ${featured ? 'text-black/75' : 'text-[#6B6F76]'}`}>{card.note}</p>
      <Link
        href={card.href}
        className={`mt-6 w-full !py-3 !text-[15px] ${featured ? `${BTN_PRIMARY} !bg-white` : `${BTN_SECONDARY} !font-semibold`}`}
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
        </ul>
      </div>
    </li>
  );
}

function Faq({ items }: { items: FaqItems }) {
  return (
    <section id="faq" className="scroll-mt-6 border-t border-[#E3E5E8]" aria-labelledby="faq-title">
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
