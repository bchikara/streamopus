'use client';

import { motion } from 'framer-motion';

/**
 * RecDot — pulsing REC/LIVE indicator with a sonar halo ring (research spec).
 * Dot scale [1,1.18,1] + a separate expanding halo ring. aria-hidden; pair with
 * a real text label beside it. Reduced-motion: static dot (handled by Framer's
 * global reduced-motion — motion respects it for these transforms).
 */
export function RecDot({ color = '#FF3B30', live = false }: { color?: string; live?: boolean }) {
  const dur = live ? 1.8 : 1.4;
  return (
    <span className="relative inline-flex h-1.5 w-1.5 items-center justify-center" aria-hidden>
      <motion.span
        className="absolute inset-0 rounded-full"
        style={{ background: color }}
        animate={{ scale: [1, 2.6, 2.6], opacity: [0.5, 0, 0] }}
        transition={{ duration: dur, repeat: Infinity, ease: 'easeOut' }}
      />
      <motion.span
        className="h-1.5 w-1.5 rounded-full"
        style={{ background: color }}
        animate={{ scale: [1, 1.18, 1], opacity: [1, 0.7, 1] }}
        transition={{ duration: dur, repeat: Infinity, ease: 'easeInOut' }}
      />
    </span>
  );
}
