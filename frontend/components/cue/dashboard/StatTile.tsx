'use client';

import { useEffect, useState } from 'react';
import { motion, useReducedMotion } from 'framer-motion';
import type { LucideIcon } from 'lucide-react';

/**
 * StatTile — a live metric tile for the command-center stats band. The number
 * ticks up on mount; a tiny sparkline-ish bar adds life. Reduced-motion safe.
 */
export function StatTile({
  icon: Icon, label, value, suffix = '', delta, index = 0,
}: {
  icon: LucideIcon;
  label: string;
  value: number;
  suffix?: string;
  delta?: string;
  index?: number;
}) {
  const reduce = useReducedMotion();
  const [n, setN] = useState(reduce ? value : 0);

  useEffect(() => {
    if (reduce) return;
    let raf = 0;
    const t0 = performance.now();
    const dur = 900 + index * 120;
    const tick = (now: number) => {
      const p = Math.min(1, (now - t0) / dur);
      setN(Math.round(value * (1 - Math.pow(1 - p, 3))));
      if (p < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [value, reduce, index]);

  return (
    <motion.div
      initial={{ opacity: 0, y: 14 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.45, delay: index * 0.06, ease: [0.23, 1, 0.32, 1] }}
      className="relative overflow-hidden rounded-cue-lg border border-white/[0.08] bg-cue-surface p-5"
    >
      <div className="flex items-center justify-between">
        <span className="grid h-9 w-9 place-items-center rounded-cue border border-white/[0.08] bg-cue-raised text-cue-lime">
          <Icon size={17} strokeWidth={1.75} />
        </span>
        {delta && <span className="font-cockpit text-[11px] font-medium text-cue-success">{delta}</span>}
      </div>
      <div className="mt-4 font-display text-3xl font-medium tracking-tight tabular-nums text-cue-text">
        {n.toLocaleString()}<span className="text-cue-muted">{suffix}</span>
      </div>
      <div className="mt-0.5 text-sm text-cue-muted">{label}</div>
    </motion.div>
  );
}
