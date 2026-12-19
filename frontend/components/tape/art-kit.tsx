'use client';

import { motion, useReducedMotion, type Variants } from 'framer-motion';

/**
 * The landing's drawing kit. One house style so every illustration reads as
 * part of a set: 1.6px black line, round joins, flat fills from the page
 * palette only (white, fog grey, lime for "Cue did this", red for "live" or
 * "something is wrong"). Lines draw once when scrolled into view; fills settle.
 */

export const INK = '#000';
export const LIME = '#C7F000';
export const RED = '#FF3B1F';
export const FOG = '#EEF0F2';
export const FILM = '#2B2E33';

export const draw: Variants = {
  hidden: { pathLength: 0, opacity: 0 },
  show: (i: number = 0) => ({
    pathLength: 1, opacity: 1,
    transition: { pathLength: { duration: 0.9, delay: i * 0.12, ease: [0.65, 0, 0.35, 1] }, opacity: { duration: 0.01, delay: i * 0.12 } },
  }),
};

export const settle: Variants = {
  hidden: { opacity: 0, scale: 0.94 },
  show: (i: number = 0) => ({ opacity: 1, scale: 1, transition: { duration: 0.5, delay: 0.5 + i * 0.12, ease: [0.16, 1, 0.3, 1] } }),
};

export const line = { stroke: INK, strokeWidth: 1.6, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const, fill: 'none' };

interface ArtProps {
  viewBox: string;
  label: string;
  children: React.ReactNode;
  className?: string;
  /** Drive the drawing from outside (e.g. a demo step) instead of on scroll. */
  state?: 'hidden' | 'show';
}

export function Art({ viewBox, label, children, className = '', state }: ArtProps) {
  const reduce = useReducedMotion();
  const controlled = state !== undefined;
  return (
    <motion.svg
      viewBox={viewBox}
      role="img"
      aria-label={label}
      className={`block h-auto w-full overflow-visible ${className}`}
      initial={reduce ? 'show' : 'hidden'}
      animate={controlled ? (reduce ? 'show' : state) : undefined}
      whileInView={controlled ? undefined : 'show'}
      viewport={{ once: true, amount: 0.4 }}
    >
      {children}
    </motion.svg>
  );
}

export function Sprockets({ x, y, w, n }: { x: number; y: number; w: number; n: number }) {
  const gap = w / n;
  return (
    <g fill="#fff">
      {Array.from({ length: n }, (_, i) => <rect key={i} x={x + i * gap + gap * 0.25} y={y} width={gap * 0.5} height={3} rx={1} />)}
    </g>
  );
}
