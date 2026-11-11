'use client';

import Link from 'next/link';
import { motion } from 'framer-motion';
import { Check, Play } from 'lucide-react';
import { MeshBackdrop } from '@/components/dark/MeshBackdrop';
import { AliveStudioMock } from '@/components/dark/AliveStudioMock';
import { DarkSections } from '@/components/dark/DarkSections';
import { MagneticButton } from '@/components/dark/MagneticButton';

// Previous Cue landing (dark direction), kept here after "The Tape" took over `/` on 2026-11-10.
// Cue — the former landing page. Warm near-black + electric-lime, Fraunces
// serif. Perf-capped WebGL mesh hero backdrop, animated product UI, masked
// headline reveal. Composed from components/dark/*.

const EASE = [0.23, 1, 0.32, 1] as const;

// importance-ranked entrance
const container = { hidden: {}, show: { transition: { staggerChildren: 0.08, delayChildren: 0.15 } } };
const item = {
  hidden: { opacity: 0, y: 12, filter: 'blur(8px)' },
  show: { opacity: 1, y: 0, filter: 'blur(0px)', transition: { duration: 0.6, ease: EASE } },
};

// masked headline line: clipped container, text rises from 110%
function RevealLine({ children, delay = 0, className = '' }: { children: React.ReactNode; delay?: number; className?: string }) {
  return (
    <span className="block overflow-hidden">
      <motion.span
        className={`block ${className}`}
        initial={{ y: '115%' }}
        animate={{ y: '0%' }}
        transition={{ duration: 0.85, ease: EASE, delay }}
      >
        {children}
      </motion.span>
    </span>
  );
}

const TRUST = ['Podcasts', 'Interviews', 'Live shows', 'Courses'];
const NAV = [
  { label: 'Product', href: '#capabilities' },
  { label: 'Creators', href: '#creators' },
  { label: 'Pricing', href: '#pricing' },
  { label: 'Download', href: '#download' },
];

export default function Home() {
  return (
    <main className="relative overflow-hidden bg-[#0B0A0A] font-body text-white">
      {/* hero backdrop — perf-capped WebGL flowing-mesh aurora (offscreen-pause,
          DPR clamp, reduced-motion + no-WebGL CSS fallback baked in) */}
      <div className="absolute inset-x-0 top-0 h-screen">
        <MeshBackdrop />
      </div>

      {/* NAV */}
      <motion.nav
        initial={{ opacity: 0, y: -8 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.6, ease: EASE }}
        className="relative z-10 mx-auto flex max-w-[1120px] items-center justify-between px-6 py-5"
      >
        <Link href="/" className="flex items-center gap-2.5">
          <span className="grid h-8 w-8 place-items-center rounded-lg bg-[#C7F000] font-display text-base font-semibold text-[#0B0A0A]">C</span>
          <span className="font-display text-xl font-medium tracking-tight">Cue</span>
        </Link>
        <div className="hidden items-center gap-9 text-sm text-white/55 md:flex">
          {NAV.map((n) => (
            <a key={n.label} href={n.href} className="transition-colors hover:text-white">{n.label}</a>
          ))}
        </div>
        <div className="flex items-center gap-3">
          <Link href="/signin" className="hidden text-sm font-medium text-white/70 transition-colors hover:text-white sm:block">Sign in</Link>
          <Link href="/signup" className="rounded-full bg-[#C7F000] px-5 py-2 text-sm font-medium text-[#0B0A0A] transition-transform hover:scale-[1.02]">
            Start free
          </Link>
        </div>
      </motion.nav>

      {/* HERO */}
      <section className="relative z-10 mx-auto grid min-h-[78svh] max-w-[1120px] grid-cols-1 items-center gap-14 px-6 pb-24 pt-12 lg:grid-cols-[1.08fr_1fr] lg:gap-16">
        <motion.div variants={container} initial="hidden" animate="show">
          <motion.div variants={item} className="mb-7 inline-flex items-center gap-2 rounded-full border border-white/10 bg-white/[0.03] px-3.5 py-1.5 font-cockpit text-[11px] uppercase tracking-[0.16em] text-white/60 backdrop-blur">
            <motion.span className="h-1.5 w-1.5 rounded-full bg-[#C7F000]" animate={{ opacity: [1, 0.4, 1] }} transition={{ duration: 1.8, repeat: Infinity }} />
            the all-in-one creator studio
          </motion.div>

          {/* signature masked headline reveal */}
          <h1 className="font-display text-[clamp(2.6rem,5.4vw,4.4rem)] font-medium leading-[1.04] tracking-[-0.02em]">
            <RevealLine delay={0.2}>From first take</RevealLine>
            <RevealLine delay={0.28}>to live audience.</RevealLine>
            <RevealLine delay={0.36} className="text-[#C7F000]">One platform.</RevealLine>
          </h1>

          <motion.p variants={item} className="mt-7 max-w-md text-xl leading-relaxed text-white/65">
            Record in studio quality, go live and multistream, edit, and grow your
            community — without juggling five tools.
          </motion.p>

          <motion.div variants={item} className="mt-9 flex flex-wrap items-center gap-3">
            <MagneticButton href="/signup" className="rounded-full bg-[#C7F000] px-6 py-3 text-base font-medium text-[#0B0A0A]">
              Start creating — free
            </MagneticButton>
            <button className="group flex items-center gap-2 rounded-full border border-white/15 px-6 py-3 text-base font-medium text-white transition-colors hover:bg-white/5">
              <Play size={15} strokeWidth={2} className="fill-current text-[#C7F000]" />
              Watch a creator’s day
            </button>
          </motion.div>

          <motion.div variants={item} className="mt-8 flex flex-wrap items-center gap-x-5 gap-y-2 text-sm text-white/50">
            {TRUST.map((x) => (
              <span key={x} className="flex items-center gap-1.5"><Check size={14} strokeWidth={2.25} className="text-[#C7F000]" />{x}</span>
            ))}
          </motion.div>
        </motion.div>

        {/* alive product UI */}
        <motion.div
          initial={{ opacity: 0, y: 24, scale: 0.96, filter: 'blur(8px)' }}
          animate={{ opacity: 1, y: 0, scale: 1, filter: 'blur(0px)' }}
          transition={{ duration: 0.8, ease: EASE, delay: 0.5 }}
          className="lg:pl-4"
        >
          <AliveStudioMock />
        </motion.div>
      </section>

      {/* rest of the page */}
      <DarkSections />
    </main>
  );
}
