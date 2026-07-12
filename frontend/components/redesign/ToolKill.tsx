'use client';

import { useRef } from 'react';
import { motion, useScroll, useTransform, type MotionValue } from 'framer-motion';

/**
 * ToolKill — the spectacle. As you scroll, your shelf of tools (with monthly
 * prices) gets swept by an orange light and goes dark/struck-through; the total
 * collapses from ~$281 to $29 and one Cue mark glows where they all were.
 */
const TOOLS = [
  { name: 'OBS', price: 0 },
  { name: 'Streamlabs', price: 25 },
  { name: 'Riverside', price: 24 },
  { name: 'Discord', price: 10 },
  { name: 'Zoom', price: 16 },
  { name: 'Google Meet', price: 12 },
  { name: 'Descript', price: 24 },
  { name: 'Restream', price: 41 },
  { name: 'CapCut', price: 10 },
  { name: 'Cue Clip', price: 29 },
  { name: 'Canva', price: 13 },
  { name: 'Buffer', price: 6 },
];
const TOTAL = TOOLS.reduce((s, t) => s + t.price, 0);

function DeadTool({ name, price, progress, i, n }: {
  name: string; price: number; progress: MotionValue<number>; i: number; n: number;
}) {
  // Each tile dies in sequence across the scroll (0.1..0.7 of the section).
  const at = 0.12 + (i / n) * 0.5;
  const dead = useTransform(progress, [at, at + 0.06], [0, 1]);
  const opacity = useTransform(dead, [0, 1], [1, 0.32]);
  const grey = useTransform(dead, [0, 1], ['saturate(1)', 'saturate(0)']);
  const lineW = useTransform(dead, [0, 1], ['0%', '100%']);

  return (
    <motion.div
      style={{ opacity, filter: grey }}
      className="relative flex items-center justify-between rounded-xl border border-white/10 bg-ink-800/60 px-4 py-3"
    >
      <span className="relative font-display text-lg font-semibold text-ink-100">
        {name}
        <motion.span
          style={{ width: lineW }}
          className="absolute left-0 top-1/2 h-[2px] -translate-y-1/2 bg-flame-500"
        />
      </span>
      <span className="font-cockpit text-sm text-ink-300">
        {price === 0 ? 'free' : `$${price}`}
      </span>
    </motion.div>
  );
}

export function ToolKill() {
  const ref = useRef<HTMLElement | null>(null);
  const { scrollYProgress } = useScroll({
    target: ref,
    offset: ['start start', 'end end'],
  });

  // headline total ticks down; final reveal scales up
  const total = useTransform(scrollYProgress, [0.1, 0.7], [TOTAL, 29]);
  const deadOpacity = useTransform(scrollYProgress, [0.7, 0.85], [0, 1]);
  const deadScale = useTransform(scrollYProgress, [0.7, 0.9], [0.9, 1]);
  const gridFade = useTransform(scrollYProgress, [0.7, 0.85], [1, 0.15]);
  const sweepY = useTransform(scrollYProgress, [0.1, 0.7], ['-20%', '120%']);

  return (
    <section ref={ref} className="relative h-[260vh] bg-ink-900">
      {/* sticky stage */}
      <div className="ck-grain sticky top-0 flex h-screen items-center overflow-hidden">
        <div className="relative z-10 mx-auto grid w-full max-w-6xl grid-cols-1 items-center gap-12 px-6 lg:grid-cols-2">
          {/* left: the running total / verdict */}
          <div>
            <div className="mb-3 font-cockpit text-[11px] uppercase tracking-[0.2em] text-flame-500">
              the math
            </div>
            <h2 className="font-display text-4xl font-extrabold leading-[1.02] text-ink-100 sm:text-5xl">
              You&apos;re paying for
              <br /> all of this.
            </h2>
            <div className="mt-8 flex items-baseline gap-3">
              <span className="font-cockpit text-sm text-ink-300">/mo</span>
              <motion.span className="font-display text-6xl font-extrabold text-ink-100 sm:text-7xl">
                <Counter value={total} prefix="$" />
              </motion.span>
            </div>

            {/* the collapse reveal */}
            <motion.div style={{ opacity: deadOpacity, scale: deadScale }} className="mt-8 origin-left">
              <div className="inline-flex items-center gap-3 rounded-xl border border-flame-500/40 bg-flame-500/10 px-5 py-3">
                <span className="grid h-8 w-8 place-items-center rounded-md bg-flame-500 font-display text-base font-extrabold text-ink-950">
                  O
                </span>
                <div className="text-left">
                  <div className="font-display text-lg font-bold text-ink-100">Cue</div>
                  <div className="font-cockpit text-[12px] text-flame-400">one platform · $29/mo</div>
                </div>
              </div>
            </motion.div>
          </div>

          {/* right: the dying shelf */}
          <motion.div style={{ opacity: gridFade }} className="relative grid grid-cols-2 gap-2.5">
            {/* orange sweep light */}
            <motion.div
              style={{ y: sweepY }}
              className="pointer-events-none absolute inset-x-0 z-20 h-24 bg-gradient-to-b from-transparent via-flame-500/25 to-transparent blur-md"
            />
            {TOOLS.map((t, i) => (
              <DeadTool key={t.name} {...t} progress={scrollYProgress} i={i} n={TOOLS.length} />
            ))}
          </motion.div>
        </div>
      </div>
    </section>
  );
}

/** Animated number readout bound to a MotionValue. */
function Counter({ value, prefix = '' }: { value: MotionValue<number>; prefix?: string }) {
  const rounded = useTransform(value, (v) => `${prefix}${Math.round(v)}`);
  return <motion.span>{rounded}</motion.span>;
}
