'use client';

import { motion } from 'framer-motion';
import type { LucideIcon } from 'lucide-react';

/** On-theme empty/coming-soon state for stub dashboard pages. */
export function ComingSoon({ icon: Icon, title, body }: { icon: LucideIcon; title: string; body: string }) {
  return (
    <motion.div
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.3, ease: [0.22, 0.61, 0.36, 1] }}
      className="mx-auto flex min-h-[60vh] max-w-md flex-col items-center justify-center text-center"
    >
      <span className="grid h-16 w-16 place-items-center rounded-cue-xl border border-cue-lime/25 bg-cue-lime/[0.06] text-cue-lime">
        <Icon size={28} strokeWidth={1.5} />
      </span>
      <span className="mt-6 inline-flex items-center gap-1.5 rounded-full border border-white/10 bg-white/[0.03] px-3 py-1 font-cockpit text-[11px] uppercase tracking-[0.16em] text-cue-muted">
        Coming soon
      </span>
      <h2 className="mt-4 font-display text-2xl font-medium tracking-tight text-cue-text">{title}</h2>
      <p className="mt-2 text-sm leading-relaxed text-cue-muted">{body}</p>
    </motion.div>
  );
}
