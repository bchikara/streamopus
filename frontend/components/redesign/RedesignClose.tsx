'use client';

import { useState } from 'react';
import Link from 'next/link';
import { motion } from 'framer-motion';
import { IntentPrompt, DEFAULT_INTENTS } from './IntentPrompt';

const ease = [0.16, 1, 0.3, 1] as const;
const reveal = {
  hidden: { opacity: 0, y: 24, filter: 'blur(6px)' },
  show: { opacity: 1, y: 0, filter: 'blur(0px)', transition: { duration: 0.7, ease } },
};

const TIERS = [
  {
    name: 'Free', price: '$0', blurb: 'Try the whole studio',
    features: ['720p · 30 min', 'Basic AI', '1 platform', 'Watermark'],
    cta: 'Start free', popular: false,
  },
  {
    name: 'Creator', price: '$29', blurb: 'For serious creators',
    features: ['1080p · unlimited', 'All AI features', '3 platforms', 'No watermark', '100GB'],
    cta: 'Start Creator', popular: true,
  },
  {
    name: 'Pro', price: '$79', blurb: 'For pros & teams',
    features: ['4K · multi-cam', '10+ platforms', 'AI avatars', 'Real-time translation', '500GB'],
    cta: 'Start Pro', popular: false,
  },
];

const FAQS = [
  { q: 'Does it really replace all those tools?', a: 'Record, go live, edit, and auto-clip to socials happen in one place — no exporting, importing, or re-uploading between apps.' },
  { q: 'What quality is the recording?', a: 'Each participant records locally in up to 4K / 48kHz, so you get studio-grade source files, not cloud-compressed video.' },
  { q: 'Can I stream to multiple platforms at once?', a: 'Yes — go live to YouTube, Twitch, X, LinkedIn and more simultaneously from a single session.' },
  { q: 'Do I need to install anything?', a: 'No. Cue runs in the browser. Desktop and mobile apps are on the roadmap.' },
];

export function RedesignClose() {
  const [open, setOpen] = useState<number | null>(0);

  return (
    <>
      {/* PRICING */}
      <section id="pricing" className="ck-grain relative bg-ink-900 py-28">
        <div className="relative z-10 mx-auto max-w-6xl px-6">
          <div className="mb-14 text-center">
            <div className="mb-3 font-cockpit text-[11px] uppercase tracking-[0.2em] text-flame-500">
              one subscription
            </div>
            <h2 className="font-display text-4xl font-extrabold tracking-tight text-ink-100 sm:text-5xl">
              Replace $280/mo with one.
            </h2>
          </div>

          <div className="grid grid-cols-1 gap-5 md:grid-cols-3">
            {TIERS.map((t) => (
              <motion.div
                key={t.name}
                variants={reveal} initial="hidden" whileInView="show" viewport={{ once: true, margin: '-60px' }}
                className={`ck-panel relative flex flex-col p-6 ${
                  t.popular ? 'ring-1 ring-flame-500/40' : ''
                }`}
              >
                {t.popular && (
                  <span className="absolute -top-2.5 left-6 rounded-full bg-flame-500 px-2.5 py-0.5 font-cockpit text-[10px] font-semibold uppercase tracking-wider text-ink-950">
                    most popular
                  </span>
                )}
                <div className="font-cockpit text-[12px] uppercase tracking-wider text-ink-200">{t.name}</div>
                <div className="mt-3 flex items-baseline gap-1">
                  <span className="font-display text-5xl font-extrabold text-ink-100">{t.price}</span>
                  <span className="font-cockpit text-sm text-ink-300">/mo</span>
                </div>
                <p className="mt-2 font-cockpit text-[13px] text-ink-300">{t.blurb}</p>
                <ul className="mt-6 flex-1 space-y-2.5">
                  {t.features.map((f) => (
                    <li key={f} className="flex items-center gap-2 font-cockpit text-[13px] text-ink-200">
                      <span className="text-signal-ready">✓</span> {f}
                    </li>
                  ))}
                </ul>
                <Link
                  href="/signup"
                  className={`mt-6 rounded-lg px-4 py-2.5 text-center font-cockpit text-sm font-medium transition-colors ${
                    t.popular
                      ? 'bg-flame-500 text-ink-950 hover:bg-flame-400'
                      : 'border border-white/12 bg-white/[0.03] text-ink-100 hover:border-flame-500/40'
                  }`}
                >
                  {t.cta}
                </Link>
              </motion.div>
            ))}
          </div>
        </div>
      </section>

      {/* FAQ */}
      <section id="faq" className="relative bg-ink-900 py-24">
        <div className="mx-auto max-w-3xl px-6">
          <h2 className="mb-10 text-center font-display text-3xl font-extrabold text-ink-100 sm:text-4xl">
            Questions
          </h2>
          <div className="space-y-3">
            {FAQS.map((f, i) => (
              <div key={i} className="ck-panel overflow-hidden">
                <button
                  onClick={() => setOpen(open === i ? null : i)}
                  className="flex w-full items-center justify-between px-5 py-4 text-left"
                >
                  <span className="font-display text-base font-semibold text-ink-100">{f.q}</span>
                  <span className={`font-cockpit text-flame-500 transition-transform ${open === i ? 'rotate-45' : ''}`}>+</span>
                </button>
                {open === i && (
                  <div className="px-5 pb-5 font-cockpit text-[13px] leading-relaxed text-ink-300">{f.a}</div>
                )}
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* FINAL CTA — intent prompt reprise */}
      <section className="ck-grain relative overflow-hidden bg-ink-900 py-32">
        <div className="pointer-events-none absolute left-1/2 top-1/2 h-[40rem] w-[40rem] -translate-x-1/2 -translate-y-1/2 rounded-full bg-flame-500/10 blur-[120px]" />
        <div className="relative z-10 mx-auto max-w-2xl px-6 text-center">
          <h2 className="font-display text-4xl font-extrabold leading-tight text-ink-100 sm:text-6xl">
            What do you want
            <br /> to make?
          </h2>
          <div className="mt-10">
            <IntentPrompt options={DEFAULT_INTENTS} />
          </div>
        </div>
      </section>

      {/* FOOTER */}
      <footer className="border-t border-white/[0.06] bg-ink-950 py-12">
        <div className="mx-auto flex max-w-6xl flex-col items-center justify-between gap-6 px-6 sm:flex-row">
          <div className="flex items-center gap-2">
            <span className="grid h-6 w-6 place-items-center rounded bg-flame-500 font-display text-xs font-extrabold text-ink-950">O</span>
            <span className="font-display font-bold text-ink-100">Cue</span>
          </div>
          <p className="ck-replaces">// the last creation tool you&apos;ll need</p>
          <div className="flex gap-5 font-cockpit text-[13px] text-ink-300">
            <a href="#" className="hover:text-ink-100">Privacy</a>
            <a href="#" className="hover:text-ink-100">Terms</a>
            <a href="#" className="hover:text-ink-100">Contact</a>
          </div>
        </div>
      </footer>
    </>
  );
}
