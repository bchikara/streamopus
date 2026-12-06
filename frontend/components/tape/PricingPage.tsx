'use client';

import { useState } from 'react';
import Link from 'next/link';
import { Check, Minus, Plus } from 'lucide-react';
import { tapeFontVars } from './fonts';
import { NoTrainingBand } from './settings/NoTrainingNote';
import { SiteFooter, SiteNav } from './SiteChrome';
import { rovingKeyDown } from '@/lib/a11y/roving';

/**
 * Pricing in the landing's language. Plans and prices come from
 * docs/PRODUCT_VISION.md (Free, Creator $29, Pro $79, Enterprise from $299).
 * Only promises the owner confirmed for launch appear here: 14-day trial,
 * 30-day refund, cancel anytime, two months free on yearly billing.
 *
 * Pattern (Linear / Riverside pricing): one billing switch that changes every
 * price at once, the recommended plan marked by colour rather than size, and
 * each paid plan listing only what it adds over the one before.
 */

type Cycle = 'monthly' | 'yearly';

interface Plan {
  name: string;
  pitch: string;
  monthly: number;
  from?: boolean;
  cta: string;
  href: string;
  adds?: string;
  features: readonly string[];
  /** What the plan does not include, shown without a tick. */
  limits?: readonly string[];
  featured?: boolean;
}

const PLANS: readonly Plan[] = [
  {
    name: 'Free',
    pitch: 'Try the whole loop on a real episode.',
    monthly: 0,
    cta: 'Start free',
    href: '/signup',
    features: ['720p recording, 30 minutes per session', 'Basic editing', 'Stream to 1 platform', '5 AI moments a month'],
    limits: ['Cue watermark on exports'],
  },
  {
    name: 'Creator',
    pitch: 'For a weekly show and its clips.',
    monthly: 29,
    cta: 'Start 14-day trial',
    href: '/signup?plan=creator',
    adds: 'Everything in Free, plus',
    features: ['1080p recording, no time limit', 'Full editing suite', 'Stream to 3 platforms at once', 'Unlimited AI moments', 'No watermark', '100 GB storage'],
    featured: true,
  },
  {
    name: 'Pro',
    pitch: 'For shows that publish everywhere.',
    monthly: 79,
    cta: 'Start 14-day trial',
    href: '/signup?plan=pro',
    adds: 'Everything in Creator, plus',
    features: ['4K recording', 'Multi-camera', 'Stream to 10+ platforms', 'AI avatars, 10 hours a month', 'Real-time translation', 'Advanced analytics', '500 GB storage', 'Priority support'],
  },
  {
    name: 'Enterprise',
    pitch: 'For networks, brands and teams.',
    monthly: 299,
    from: true,
    cta: 'Talk to us',
    href: '/contact',
    adds: 'Everything in Pro, plus',
    features: ['White-label', 'Unlimited everything', 'Custom integrations', 'SSO', 'Dedicated support', 'SLA guarantee'],
  },
];

const FAQ = [
  { q: 'How does the free trial work?', a: 'Creator and Pro start with a 14-day free trial, and you do not need a card to begin. At the end you choose a plan or stay on Free.' },
  { q: 'Can I cancel anytime?', a: 'Yes. Cancel from your account settings whenever you like. There are no cancellation fees.' },
  { q: 'Do you offer refunds?', a: 'Yes. If Cue is not right for you, ask within 30 days of paying and we refund you in full.' },
  { q: 'How does yearly billing work?', a: 'Pay for a year up front and get two months free: you pay for ten months and get twelve.' },
  { q: 'What is an AI moment?', a: 'One clip Cue finds in your recording and cuts for you, captioned and sized for a platform. Free includes five a month; paid plans have no limit.' },
] as const;

const FOCUS = 'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-black';

export function PricingPage() {
  const [cycle, setCycle] = useState<Cycle>('monthly');
  return (
    <main className={`${tapeFontVars} min-h-screen overflow-x-clip bg-white font-tape text-black antialiased`}>
      <SiteNav />
      <section className="mx-auto max-w-[1280px] px-5 pb-24 pt-12 sm:px-8 sm:pt-20" aria-labelledby="pricing-title">
        <div className="grid gap-8 lg:grid-cols-[minmax(0,7fr)_minmax(0,5fr)] lg:items-end lg:gap-16">
          <h1 id="pricing-title" className="font-tape-display text-[clamp(2.4rem,5vw,4.4rem)] font-medium leading-[1] tracking-[-0.03em] [text-wrap:balance]">
            One subscription instead of eight.
          </h1>
          <div className="lg:pb-2">
            <p className="max-w-[44ch] text-[18px] leading-relaxed text-[#4A4E55]">
              Recording, streaming, editing, clipping and posting in one place. Start free, and upgrade when
              you need more hours, more platforms or more AI.
            </p>
            <CycleSwitch cycle={cycle} onChange={setCycle} />
          </div>
        </div>
        <ul className="mt-14 grid gap-4 md:grid-cols-2 xl:grid-cols-4">
          {PLANS.map((p) => <PlanCard key={p.name} plan={p} cycle={cycle} />)}
        </ul>
        <p className="mt-8 text-[15px] text-[#6B6F76]">Prices in US dollars. Paid plans include a 14-day free trial and a 30-day refund.</p>
      </section>
      <NoTrainingBand />
      <Faq />
      <SiteFooter />
    </main>
  );
}

function CycleSwitch({ cycle, onChange }: { cycle: Cycle; onChange: (c: Cycle) => void }) {
  return (
    <div className="mt-7 inline-flex items-center gap-1 rounded-full border border-[#E3E5E8] p-1" role="radiogroup" onKeyDown={(e) => rovingKeyDown(e, '[role="radio"]', { activate: true, orientation: 'both' })} aria-label="Billing period">
      {(['monthly', 'yearly'] as const).map((c) => (
        <button
          key={c}
          type="button"
          role="radio"
          aria-checked={cycle === c}
          onClick={() => onChange(c)}
          className={`flex items-center gap-2 rounded-full px-5 py-2.5 text-[15px] font-medium transition-colors ${FOCUS} ${cycle === c ? 'bg-black text-white' : 'text-[#4A4E55] hover:text-black'}`}
        >
          {c === 'monthly' ? 'Monthly' : 'Yearly'}
          {c === 'yearly' && <span className={`rounded-full px-2 py-0.5 text-[12px] font-semibold ${cycle === c ? 'bg-[#C7F000] text-black' : 'bg-[#EEF0F2] text-black'}`}>2 months free</span>}
        </button>
      ))}
    </div>
  );
}

function price(plan: Plan, cycle: Cycle) {
  if (plan.monthly === 0) return { main: '$0', note: 'Free forever' };
  if (cycle === 'monthly') return { main: `$${plan.monthly}`, note: plan.from ? 'From, per month' : 'Per month' };
  const yearly = plan.monthly * 10;
  return { main: `$${Math.round(yearly / 12)}`, note: `${plan.from ? 'From ' : ''}$${yearly.toLocaleString('en-US')} billed yearly` };
}

function PlanCard({ plan, cycle }: { plan: Plan; cycle: Cycle }) {
  const { main, note } = price(plan, cycle);
  const featured = plan.featured;
  return (
    <li className={`flex flex-col rounded-[22px] border p-6 ${featured ? 'border-2 border-black bg-[#C7F000]' : 'border-[#E3E5E8] bg-white'}`}>
      <p className="text-[20px] font-semibold">{plan.name}</p>
      <p className={`mt-1 min-h-[2.6em] text-[15px] leading-snug ${featured ? 'text-black/75' : 'text-[#4A4E55]'}`}>{plan.pitch}</p>
      <p className="mt-6 flex items-baseline gap-1.5">
        <span className="font-tape-display text-[48px] font-medium leading-none tracking-[-0.03em] tabular-nums">{main}</span>
        {plan.monthly !== 0 && <span className={featured ? 'text-black/75' : 'text-[#6B6F76]'}>/mo</span>}
      </p>
      <p className={`mt-1.5 text-[14px] ${featured ? 'text-black/75' : 'text-[#6B6F76]'}`}>{note}</p>
      <Link
        href={plan.href}
        className={`mt-6 rounded-full px-5 py-3 text-center text-[15px] font-medium transition-colors ${FOCUS} ${featured ? 'bg-black text-white hover:bg-[#2a2a2a]' : 'border-[1.5px] border-black hover:bg-black hover:text-white'}`}
      >
        {plan.cta}
      </Link>
      <div className={`mt-6 border-t pt-5 ${featured ? 'border-black/15' : 'border-[#E3E5E8]'}`}>
        {plan.adds && <p className="mb-3 text-[14px] font-medium">{plan.adds}</p>}
        <ul className="space-y-2.5 text-[15px] leading-snug">
          {plan.features.map((f) => (
            <li key={f} className="flex gap-2.5">
              <span className={`mt-[3px] grid h-[18px] w-[18px] shrink-0 place-items-center rounded-full ${featured ? 'bg-black text-[#C7F000]' : 'bg-[#C7F000] text-black'}`}>
                <Check size={11} strokeWidth={3} />
              </span>
              {f}
            </li>
          ))}
          {plan.limits?.map((f) => (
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

function Faq() {
  return (
    <section className="border-t border-[#E3E5E8]" aria-labelledby="faq-title">
      <div className="mx-auto grid max-w-[1280px] gap-10 px-5 py-24 sm:px-8 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] lg:gap-20">
        <h2 id="faq-title" className="font-tape-display text-[clamp(2rem,3.6vw,3rem)] font-medium leading-[1.02] tracking-[-0.025em]">
          Questions about paying.
        </h2>
        <div className="divide-y divide-[#E3E5E8] border-y border-[#E3E5E8]">
          {FAQ.map(({ q, a }, i) => (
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
