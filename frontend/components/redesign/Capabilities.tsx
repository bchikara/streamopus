'use client';

import { motion } from 'framer-motion';
import { ModulePanel } from './ModulePanel';
import { LiveBadge } from './LiveBadge';
import { LevelMeter } from './LevelMeter';
import { ClipRail } from './ClipRail';

const ease = [0.16, 1, 0.3, 1] as const;

const reveal = {
  hidden: { opacity: 0, y: 28, filter: 'blur(8px)' },
  show: (i: number) => ({
    opacity: 1, y: 0, filter: 'blur(0px)',
    transition: { delay: i * 0.08, duration: 0.7, ease },
  }),
};

/** Capability grid in cockpit language — each panel names the tool it retires. */
export function Capabilities() {
  return (
    <section id="capabilities" className="ck-grain relative bg-ink-900 py-28">
      <div className="relative z-10 mx-auto max-w-6xl px-6">
        <div className="mb-14 text-center">
          <div className="mb-3 font-cockpit text-[11px] uppercase tracking-[0.2em] text-flame-500">
            one window
          </div>
          <h2 className="font-display text-4xl font-extrabold tracking-tight text-ink-100 sm:text-5xl">
            The whole studio,
            <br /> in one place.
          </h2>
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <motion.div
            custom={0} variants={reveal} initial="hidden" whileInView="show" viewport={{ once: true, margin: '-80px' }}
            className="lg:col-span-2"
          >
            <ModulePanel title="Go Live" replaces="OBS + Streamlabs + Restream" status={{ label: 'live', tone: 'live' }}>
              <div className="flex h-32 items-center justify-center rounded-lg border border-white/[0.06] bg-ink-700">
                <div className="flex flex-col items-center gap-3">
                  <LiveBadge />
                  <span className="font-cockpit text-[12px] text-ink-200">stream to every platform at once</span>
                </div>
              </div>
            </ModulePanel>
          </motion.div>

          <motion.div custom={1} variants={reveal} initial="hidden" whileInView="show" viewport={{ once: true, margin: '-80px' }}>
            <ModulePanel title="Record" replaces="Riverside" status={{ label: '4K · 48kHz', tone: 'data' }}>
              <div className="space-y-3">
                <LevelMeter />
                <p className="font-cockpit text-[12px] leading-relaxed text-ink-200">
                  Local studio-grade capture for every guest. No more cloud-compressed audio.
                </p>
              </div>
            </ModulePanel>
          </motion.div>

          <motion.div custom={2} variants={reveal} initial="hidden" whileInView="show" viewport={{ once: true, margin: '-80px' }}>
            <ModulePanel title="Call" replaces="Zoom · Meet · Discord" status={{ label: 'ready', tone: 'ready' }}>
              <div className="grid grid-cols-2 gap-2">
                {['you', 'guest', 'guest', '+ add'].map((g, i) => (
                  <div key={i} className="flex h-12 items-center justify-center rounded-md border border-white/[0.06] bg-ink-700 font-cockpit text-[11px] text-ink-200">
                    {g}
                  </div>
                ))}
              </div>
            </ModulePanel>
          </motion.div>

          <motion.div custom={3} variants={reveal} initial="hidden" whileInView="show" viewport={{ once: true, margin: '-80px' }}>
            <ModulePanel title="Edit" replaces="Descript + Premiere" status={{ label: 'transcript', tone: 'data' }}>
              <p className="font-cockpit text-[12px] leading-relaxed text-ink-200">
                Edit video by editing the transcript. Remove filler words in one click.
              </p>
            </ModulePanel>
          </motion.div>

          <motion.div
            custom={4} variants={reveal} initial="hidden" whileInView="show" viewport={{ once: true, margin: '-80px' }}
            className="lg:col-span-1"
          >
            <ModulePanel title="Auto-clips" replaces="Cue Clip + CapCut" status={{ label: 'rendering', tone: 'warn' }}>
              <ClipRail />
            </ModulePanel>
          </motion.div>
        </div>
      </div>
    </section>
  );
}
