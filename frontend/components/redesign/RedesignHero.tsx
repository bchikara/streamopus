'use client';

import { motion } from 'framer-motion';
import { LivingBackground } from './LivingBackground';
import { IntentPrompt, DEFAULT_INTENTS } from './IntentPrompt';
import { ModulePanel } from './ModulePanel';
import { LiveBadge } from './LiveBadge';
import { LevelMeter } from './LevelMeter';
import { ClipRail } from './ClipRail';

const KILLS = ['OBS', 'Streamlabs', 'Riverside', 'Discord', 'Zoom', 'Meet', 'Cue Clip'];

const ease = [0.16, 1, 0.3, 1] as const;
const rise = {
  hidden: { opacity: 0, y: 24, filter: 'blur(8px)' },
  show: (i: number) => ({
    opacity: 1, y: 0, filter: 'blur(0px)',
    transition: { delay: 0.15 + i * 0.09, duration: 0.8, ease },
  }),
};

export function RedesignHero() {
  return (
    <section className="ck-grain relative min-h-screen overflow-hidden bg-ink-900">
      {/* Living WebGL backdrop */}
      <LivingBackground />
      {/* top + bottom fade so content reads */}
      <div className="pointer-events-none absolute inset-0 z-[1] bg-gradient-to-b from-ink-900/70 via-transparent to-ink-900" />

      {/* HUD frame corners */}
      {['left-5 top-24', 'right-5 top-24', 'left-5 bottom-6', 'right-5 bottom-6'].map((pos, i) => (
        <div
          key={i}
          className={`pointer-events-none absolute z-[2] h-6 w-6 border-flame-500/40 ${pos} ${
            i === 0 ? 'border-l border-t' : i === 1 ? 'border-r border-t' : i === 2 ? 'border-b border-l' : 'border-b border-r'
          }`}
        />
      ))}

      <div className="relative z-10 mx-auto flex min-h-screen max-w-6xl flex-col items-center justify-center px-6 pt-28 pb-16 text-center">
        {/* eyebrow */}
        <motion.div
          custom={0} variants={rise} initial="hidden" animate="show"
          className="mb-7 inline-flex items-center gap-2 rounded-full border border-white/10 bg-white/[0.03] px-3.5 py-1.5 font-cockpit text-[11px] uppercase tracking-[0.18em] text-ink-200 backdrop-blur"
        >
          <span className="h-1.5 w-1.5 rounded-full bg-flame-500 animate-live-pulse" />
          one platform · {KILLS.length} tools retired
        </motion.div>

        {/* headline */}
        <motion.h1
          custom={1} variants={rise} initial="hidden" animate="show"
          className="font-display text-5xl font-extrabold leading-[0.98] tracking-tight text-ink-100 sm:text-7xl"
        >
          Say it.
          <br />
          <span className="text-flame-500">Watch it build.</span>
        </motion.h1>

        <motion.p
          custom={2} variants={rise} initial="hidden" animate="show"
          className="mt-6 max-w-xl font-cockpit text-sm leading-relaxed text-ink-200 sm:text-base"
        >
          Go live, record studio-quality, and auto-clip to socials — from one prompt.
          The studio that replaces your whole shelf of tools.
        </motion.p>

        {/* the hero prompt */}
        <motion.div
          custom={3} variants={rise} initial="hidden" animate="show"
          className="mt-10 w-full max-w-2xl"
        >
          <IntentPrompt options={DEFAULT_INTENTS} />
        </motion.div>

        {/* the kill list — scrolling marquee of retired tools */}
        <motion.div
          custom={4} variants={rise} initial="hidden" animate="show"
          className="mt-10 flex flex-wrap items-center justify-center gap-x-3 gap-y-2 font-cockpit text-[12px] text-ink-300"
        >
          <span className="text-ink-200">replaces</span>
          {KILLS.map((k) => (
            <span key={k} className="text-ink-300 line-through decoration-flame-500/60">
              {k}
            </span>
          ))}
        </motion.div>

        {/* floating cockpit preview strip */}
        <motion.div
          custom={6} variants={rise} initial="hidden" animate="show"
          className="mt-16 grid w-full max-w-4xl grid-cols-1 gap-4 text-left sm:grid-cols-3"
          style={{ perspective: 1200 }}
        >
          <div style={{ transform: 'rotateX(8deg) translateZ(0)' }} className="sm:col-span-1">
            <ModulePanel title="Scene" replaces="OBS + Streamlabs" status={{ label: 'live', tone: 'live' }}>
              <div className="flex h-16 items-center justify-center rounded-md border border-white/[0.06] bg-ink-700">
                <LiveBadge />
              </div>
            </ModulePanel>
          </div>
          <div style={{ transform: 'rotateX(8deg)' }}>
            <ModulePanel title="Record" replaces="Riverside" status={{ label: '4K', tone: 'data' }}>
              <LevelMeter />
            </ModulePanel>
          </div>
          <div style={{ transform: 'rotateX(8deg)' }}>
            <ModulePanel title="Clips" replaces="Cue Clip" status={{ label: 'rendering', tone: 'warn' }}>
              <ClipRail clips={[{ id: 'a', label: 'r1' }, { id: 'b', label: 'r2', rendering: 64 }]} />
            </ModulePanel>
          </div>
        </motion.div>
      </div>
    </section>
  );
}
