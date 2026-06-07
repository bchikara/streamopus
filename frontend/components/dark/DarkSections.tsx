'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { motion, useReducedMotion } from 'framer-motion';
import { Check, Radio, Scissors, Users, Video } from 'lucide-react';
import { RecDot } from './RecDot';
import { ScrollLottie } from './ScrollLottie';
import { BrandIcon, type BrandName } from './BrandIcon';

/** Viewer counter that drifts upward — reads as a live, growing audience.
 *  Static under reduced-motion (no interval). */
function LiveViewers() {
  const reduce = useReducedMotion();
  const [n, setN] = useState(1284);
  useEffect(() => {
    if (reduce) return;
    const id = setInterval(() => setN((v) => v + Math.floor(Math.random() * 7) - 2), 2200);
    return () => clearInterval(id);
  }, [reduce]);
  return <span className="tabular-nums">{n.toLocaleString()}</span>;
}

const EASE = [0.23, 1, 0.32, 1] as const;

/**
 * Reusable scroll-in reveal (blur + rise, once). Robust: content is visible by
 * default; the entrance is an enhancement that plays when JS + the observer are
 * available. Honors reduced-motion (no movement, just present).
 */
function Reveal({ children, delay = 0, className = '' }: { children: React.ReactNode; delay?: number; className?: string }) {
  const reduce = useReducedMotion();
  if (reduce) return <div className={className}>{children}</div>;
  return (
    <motion.div
      initial={{ opacity: 0, y: 24, filter: 'blur(6px)' }}
      whileInView={{ opacity: 1, y: 0, filter: 'blur(0px)' }}
      viewport={{ once: true, amount: 0.15 }}
      transition={{ duration: 0.6, ease: EASE, delay }}
      className={className}
    >
      {children}
    </motion.div>
  );
}

/* ── small dark product mockups per pillar ───────────────────────────────── */

function LiveMock() {
  return (
    <div className="overflow-hidden rounded-2xl border border-white/[0.08] bg-[#121010] p-4 shadow-[0_40px_100px_-50px_rgba(0,0,0,0.9)]">
      <div className="relative aspect-video overflow-hidden rounded-lg border border-white/[0.06] bg-[#1A1614]">
        <div className="absolute left-1/2 top-1/2 h-12 w-12 -translate-x-1/2 -translate-y-1/2 rounded-full bg-gradient-to-br from-[#C7F000] to-[#6B8000]" />
        <span className="absolute left-2 top-2 inline-flex items-center gap-1.5 rounded-full bg-[#FF3B30] px-2 py-0.5 font-cockpit text-[10px] font-bold text-white">
          <RecDot color="#ffffff" live /> LIVE
        </span>
        <span className="absolute right-2 top-2 inline-flex items-center gap-1 rounded-full bg-black/50 px-2 py-0.5 font-cockpit text-[10px] text-white/80">
          <span className="h-1 w-1 rounded-full bg-[#C7F000]" /><LiveViewers />
        </span>
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        {(['youtube', 'twitch', 'x', 'linkedin'] as BrandName[]).map((d) => (
          <span key={d} className="grid h-7 w-7 place-items-center rounded-md border border-white/[0.08] text-white/55">
            <BrandIcon name={d} size={13} />
          </span>
        ))}
        <span className="ml-auto font-cockpit text-[10px] text-[#C7F000]">streaming to 4 →</span>
      </div>
    </div>
  );
}

function EditorMock() {
  return (
    <div className="overflow-hidden rounded-2xl border border-white/[0.08] bg-[#121010] p-4 shadow-[0_40px_100px_-50px_rgba(0,0,0,0.9)]">
      <div className="grid grid-cols-[1.3fr_1fr] gap-3">
        <div className="space-y-1.5">
          {[90, 70, 100, 55, 80].map((w, i) => (
            <div key={i} className="flex items-center gap-1.5">
              <span className="font-cockpit text-[9px] text-white/40">0:0{i}</span>
              <span className="h-2 rounded" style={{ width: `${w}%`, background: i === 2 ? '#C7F00055' : '#241F1B' }} />
            </div>
          ))}
        </div>
        <div className="flex aspect-video items-center justify-center overflow-hidden rounded-lg border border-white/[0.06] bg-[#1A1614]">
          {/* tasteful, play-once abstract audio motif (lazy Lottie) */}
          <ScrollLottie name="audio-playing" className="h-3/4 w-3/4 opacity-80" loop />
        </div>
      </div>
      <div className="mt-3 space-y-1.5">
        {['#C7F000', '#3A332C'].map((c, i) => (
          <div key={i} className="flex h-5 items-center gap-1 rounded-md border border-white/[0.06] px-1">
            {Array.from({ length: 9 }).map((_, j) => (
              <span key={j} className="h-2.5 flex-1 rounded-sm" style={{ background: c, opacity: i === 0 ? 0.5 : 0.5 }} />
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}

function CommunityMock() {
  return (
    <div className="overflow-hidden rounded-2xl border border-white/[0.08] bg-[#121010] p-5 shadow-[0_40px_100px_-50px_rgba(0,0,0,0.9)]">
      <div className="flex -space-x-2.5">
        {Array.from({ length: 7 }).map((_, i) => (
          <span key={i} className="h-9 w-9 rounded-full border-2 border-[#121010] bg-gradient-to-br from-[#C7F000] to-[#6B8000]" style={{ opacity: 1 - i * 0.1 }} />
        ))}
      </div>
      <div className="mt-4 space-y-2">
        {['Maya joined your channel', 'New comment on “Ep. 12”', 'Jordan became a member ✦'].map((m, i) => (
          <div key={i} className="flex items-center gap-2 rounded-lg border border-white/[0.06] px-3 py-2">
            <span className="h-1.5 w-1.5 rounded-full bg-[#3FB950]" />
            <span className="font-cockpit text-[11px] text-white/65">{m}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

const PILLARS = [
  { n: '01', tag: 'RECORD', Icon: Video, title: 'Record like a studio.', body: 'Every guest captured locally in up to 4K — crisp separate tracks, never cloud-compressed. If the network drops mid-take, recording keeps rolling and uploads when you’re back.', mock: 'studio', flip: false },
  { n: '02', tag: 'GO LIVE', Icon: Radio, title: 'Go live everywhere, at once.', body: 'Multistream to YouTube, Twitch, X and more from one place — with live translation so every guest is understood. Your best moments auto-clip and post to socials while you’re still on air.', mock: 'live', flip: true },
  { n: '03', tag: 'EDIT', Icon: Scissors, title: 'Edit by editing the words.', body: 'Trim the video by trimming the transcript. Drag, cut, done — editing for people who’d rather be creating.', mock: 'editor', flip: false },
  { n: '04', tag: 'COMMUNITY', Icon: Users, title: 'Bring your people with you.', body: 'Invite guests, grow members, and keep your audience close — no extra apps, no scattered links.', mock: 'community', flip: true },
];

function PillarMock({ kind }: { kind: string }) {
  if (kind === 'live') return <LiveMock />;
  if (kind === 'editor') return <EditorMock />;
  if (kind === 'community') return <CommunityMock />;
  // studio (reuse the alive one would double-import; simple static studio here)
  return (
    <div className="overflow-hidden rounded-2xl border border-white/[0.08] bg-[#121010] p-4 shadow-[0_40px_100px_-50px_rgba(0,0,0,0.9)]">
      <div className="grid grid-cols-2 gap-2.5">
        {['Host', 'Guest', 'Guest', 'Screen'].map((l, i) => (
          <div key={i} className="relative aspect-video rounded-lg border border-white/[0.06] bg-[#1A1614]">
            <div className="absolute left-1/2 top-[42%] h-9 w-9 -translate-x-1/2 -translate-y-1/2 rounded-full bg-gradient-to-br from-[#C7F000] to-[#6B8000]" />
            <span className="absolute bottom-1.5 left-2 font-cockpit text-[10px] text-white/70">{l}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

const TIERS = [
  { name: 'Free', price: '$0', blurb: 'Try the whole studio', features: ['720p · 30 min', '1 platform', 'Basic editing'], cta: 'Start free', popular: false },
  { name: 'Creator', price: '$29', blurb: 'For serious creators', features: ['1080p · unlimited', '3 platforms', 'Full editing', 'No watermark'], cta: 'Start Creator', popular: true },
  { name: 'Pro', price: '$79', blurb: 'For pros & teams', features: ['4K · multi-cam', '10+ platforms', 'Real-time translation', '500GB'], cta: 'Start Pro', popular: false },
];

export function DarkSections() {
  return (
    <div className="relative z-10 bg-[#0A0807] text-white">
      {/* PROOF STRIP */}
      <section className="border-y border-white/[0.06] px-6 py-12">
        <Reveal className="mx-auto max-w-[1120px]">
          <p className="mb-6 text-center text-sm text-white/45">Trusted by creators making</p>
          <div className="flex flex-wrap items-center justify-center gap-x-12 gap-y-4 opacity-50">
            {['Acme FM', 'Northwind', 'Studio 9', 'The Daily', 'Loophole', 'Verve'].map((l) => (
              <span key={l} className="font-display text-lg text-white">{l}</span>
            ))}
          </div>
        </Reveal>
      </section>

      {/* REFRAME LINE */}
      <section className="px-6 py-24 md:py-28">
        <Reveal className="mx-auto max-w-[820px] text-center">
          <p className="font-display text-[clamp(1.8rem,3.6vw,2.6rem)] font-medium leading-[1.25] tracking-[-0.01em]">
            Most creators run a studio out of six browser tabs.
            <span className="text-white/45"> Cue is the one.</span>
          </p>
        </Reveal>
      </section>

      {/* NUMBERED CAPABILITY PILLARS */}
      {PILLARS.map((p, pi) => (
        <section key={p.n} id={pi === 0 ? 'capabilities' : undefined} className="scroll-mt-20 px-6 py-20 md:py-24">
          <div className={`mx-auto flex max-w-[1120px] flex-col items-center gap-12 lg:flex-row lg:gap-20 ${p.flip ? 'lg:flex-row-reverse' : ''}`}>
            <Reveal className="flex-1">
              <div className="flex items-center gap-3">
                <span className="grid h-9 w-9 place-items-center rounded-lg border border-[#C7F000]/25 bg-[#C7F000]/[0.06] text-[#C7F000]">
                  <p.Icon size={17} strokeWidth={1.75} />
                </span>
                <span className="font-cockpit text-[12px] uppercase tracking-[0.16em] text-white/45">{p.tag}</span>
                <span className="ml-auto font-display text-2xl font-medium text-white/15">{p.n}</span>
              </div>
              <h2 className="mt-4 font-display text-[clamp(2rem,4vw,2.7rem)] font-medium leading-[1.1] tracking-[-0.02em]">{p.title}</h2>
              <p className="mt-5 max-w-md text-lg leading-relaxed text-white/60">{p.body}</p>
            </Reveal>
            <Reveal delay={0.1} className="w-full flex-1"><PillarMock kind={p.mock} /></Reveal>
          </div>
        </section>
      ))}

      {/* TESTIMONIAL */}
      <section className="px-6 py-24 md:py-28">
        <Reveal className="mx-auto max-w-[760px] text-center">
          <p className="font-display text-[clamp(1.6rem,3.2vw,2.3rem)] font-medium leading-[1.3]">
            “I record, go live, and post clips without ever leaving Cue. It replaced four
            subscriptions and an entire afternoon of my week.”
          </p>
          <div className="mt-7 flex items-center justify-center gap-3">
            <span className="h-10 w-10 rounded-full bg-gradient-to-br from-[#C7F000] to-[#6B8000]" />
            <div className="text-left">
              <div className="font-medium">Maya Okafor</div>
              <div className="text-sm text-white/50">Host, The Daily Loop</div>
            </div>
          </div>
        </Reveal>
      </section>

      {/* PRICING */}
      <section id="pricing" className="scroll-mt-20 border-t border-white/[0.06] px-6 py-24 md:py-28">
        <div className="mx-auto max-w-[1120px]">
          <Reveal className="mb-14 text-center">
            <h2 className="font-display text-[clamp(2rem,4vw,2.8rem)] font-medium tracking-[-0.02em]">One subscription. The whole studio.</h2>
          </Reveal>
          <div className="grid grid-cols-1 gap-5 md:grid-cols-3">
            {TIERS.map((t, i) => (
              <Reveal key={t.name} delay={i * 0.08}>
                <div className={`flex h-full flex-col rounded-2xl border bg-[#121010] p-7 ${t.popular ? 'border-[#C7F000]/50' : 'border-white/[0.08]'}`}>
                  <div className="font-cockpit text-[12px] uppercase tracking-wider text-white/45">{t.name}</div>
                  <div className="mt-3 flex items-baseline gap-1">
                    <span className="font-display text-5xl font-medium">{t.price}</span>
                    <span className="text-sm text-white/45">/mo</span>
                  </div>
                  <p className="mt-2 text-sm text-white/50">{t.blurb}</p>
                  <ul className="mt-6 flex-1 space-y-2.5 text-sm">
                    {t.features.map((f) => (
                      <li key={f} className="flex items-center gap-2 text-white/75"><Check size={15} strokeWidth={2.25} className="shrink-0 text-[#C7F000]" />{f}</li>
                    ))}
                  </ul>
                  <Link href="/signup" className={`mt-7 rounded-full px-5 py-2.5 text-center text-sm font-medium transition-transform hover:scale-[1.02] ${t.popular ? 'bg-[#C7F000] text-[#0A0807]' : 'border border-white/12 text-white'}`}>{t.cta}</Link>
                </div>
              </Reveal>
            ))}
          </div>
        </div>
      </section>

      {/* FINAL CTA */}
      <section className="px-6 py-28 text-center">
        <Reveal>
          <h2 className="font-display text-[clamp(2.4rem,5vw,3.6rem)] font-medium tracking-[-0.02em]">Ready when you are.</h2>
          <p className="mx-auto mt-5 max-w-md text-lg text-white/55">Everything a creator needs — one place, one subscription.</p>
          <Link href="/signup" className="mt-9 inline-block rounded-full bg-[#C7F000] px-8 py-3.5 text-base font-medium text-[#0A0807] transition-transform hover:scale-[1.02]">Start creating — free</Link>
        </Reveal>
      </section>

      {/* FOOTER */}
      <footer className="border-t border-white/[0.06] px-6 py-12">
        <div className="mx-auto flex max-w-[1120px] flex-col items-center gap-7 sm:flex-row sm:justify-between">
          <div className="flex items-center gap-2">
            <span className="grid h-6 w-6 place-items-center rounded bg-[#C7F000] font-display text-xs font-semibold text-[#0A0807]">C</span>
            <span className="font-display text-lg font-medium">Cue</span>
          </div>
          <div className="flex gap-6 text-sm text-white/50">
            {[
              { label: 'Privacy', href: '/privacy' },
              { label: 'Terms', href: '/terms' },
              { label: 'Pricing', href: '#pricing' },
              { label: 'Contact', href: '/contact' },
            ].map((l) => (
              <Link key={l.label} href={l.href} className="transition-colors hover:text-white/85">{l.label}</Link>
            ))}
          </div>
          {/* social row — monochrome brand logos, lime on hover */}
          <div className="flex items-center gap-1.5">
            {(['youtube', 'x', 'instagram', 'tiktok', 'linkedin'] as BrandName[]).map((s) => (
              <a
                key={s}
                href="#"
                aria-label={s}
                className="grid h-9 w-9 place-items-center rounded-full border border-white/[0.08] text-white/55 transition-colors hover:border-[#C7F000]/40 hover:text-[#C7F000]"
              >
                <BrandIcon name={s} size={15} />
              </a>
            ))}
          </div>
        </div>
      </footer>
    </div>
  );
}
