'use client';

import { motion } from 'framer-motion';
import { Art, FOG, INK, LIME, RED, draw, line, settle } from './art-kit';

/**
 * One drawing per AI step. They are driven by the demo (state = 'show' when
 * Cue reaches that step) rather than by scroll, so the illustrations are the
 * AI visibly doing the job: rubbing out, shortening, marking, writing.
 */

const VB = '0 0 220 130';
const txt = { fontFamily: 'var(--font-tape-body)', fill: INK } as const;
type State = 'hidden' | 'show';

export function EraseArt({ state }: { state: State }) {
  return (
    <Art viewBox={VB} label="An eraser rubbing out the word um" state={state}>
      <motion.rect variants={draw} {...line} fill="#fff" x="22" y="40" width="96" height="40" rx="8" />
      <motion.text variants={settle} x="70" y="67" fontSize="20" fontWeight={600} textAnchor="middle" {...txt} fill="#9AA0A8">um,</motion.text>
      <motion.path variants={draw} custom={2} {...line} stroke={RED} strokeWidth={2.2} d="M36 60 H104" />
      <motion.g variants={settle} custom={2}>
        <g transform="rotate(-28 150 70)">
          <rect x="116" y="52" width="80" height="34" rx="6" fill={LIME} stroke={INK} strokeWidth={1.6} />
          <path d="M146 52 V86" stroke={INK} strokeWidth={1.6} />
        </g>
      </motion.g>
      <motion.g variants={settle} custom={3} fill="#9AA0A8">
        <circle cx="112" cy="96" r="2.4" /><circle cx="124" cy="104" r="1.8" /><circle cx="104" cy="106" r="1.6" />
      </motion.g>
    </Art>
  );
}

export function TightenArt({ state }: { state: State }) {
  return (
    <Art viewBox={VB} label="A long pause squeezed down to a short one" state={state}>
      <motion.rect variants={settle} {...line} fill="#fff" strokeDasharray="5 5" x="14" y="22" width="192" height="30" rx="7" />
      <motion.text variants={settle} x="110" y="42" fontSize="12" textAnchor="middle" {...txt} fill="#6B6F76">2.4s of silence</motion.text>
      <motion.path variants={draw} custom={1} {...line} d="M30 66 L82 92 M190 66 L138 92 M82 92 l-10 1 M82 92 l-3 -9 M138 92 l10 1 M138 92 l3 -9" />
      <motion.g variants={settle} custom={2}>
        <rect x="84" y="88" width="52" height="28" rx="7" fill={LIME} stroke={INK} strokeWidth={1.6} />
        <text x="110" y="107" fontSize="12" fontWeight={700} textAnchor="middle" {...txt}>0.4s</text>
      </motion.g>
    </Art>
  );
}

export function MarkArt({ state }: { state: State }) {
  return (
    <Art viewBox={VB} label="A highlighter marking the best line in a transcript" state={state}>
      <motion.rect variants={draw} {...line} fill="#fff" x="14" y="12" width="150" height="106" rx="8" />
      <motion.path variants={draw} custom={1} {...line} stroke="#9AA0A8" d="M30 34 H140 M30 50 H120" />
      <motion.rect variants={settle} custom={1} x="24" y="60" width="126" height="16" rx="3" fill={LIME} />
      <motion.path variants={draw} custom={2} {...line} d="M30 68 H142" />
      <motion.path variants={draw} custom={2} {...line} stroke="#9AA0A8" d="M30 90 H134 M30 104 H96" />
      <motion.g variants={settle} custom={3}>
        <g transform="rotate(38 176 74)">
          <rect x="160" y="40" width="30" height="62" rx="6" fill="#fff" stroke={INK} strokeWidth={1.6} />
          <rect x="160" y="40" width="30" height="16" rx="6" fill={LIME} stroke={INK} strokeWidth={1.6} />
          <path d="M166 102 L175 116 L184 102 Z" fill={LIME} stroke={INK} strokeWidth={1.6} strokeLinejoin="round" />
        </g>
      </motion.g>
      <motion.g variants={settle} custom={4}>
        <path d="M196 20 l2.5 6 6 2.5 -6 2.5 -2.5 6 -2.5 -6 -6 -2.5 6 -2.5 z" fill={INK} />
      </motion.g>
    </Art>
  );
}

export function DraftArt({ state }: { state: State }) {
  return (
    <Art viewBox={VB} label="A pen writing a post draft for a vertical clip" state={state}>
      <motion.rect variants={draw} {...line} fill={FOG} x="16" y="10" width="62" height="110" rx="10" />
      <motion.path variants={settle} custom={1} d="M40 52 l14 9 -14 9 z" fill={INK} />
      <motion.rect variants={draw} custom={1} {...line} fill="#fff" x="92" y="22" width="116" height="86" rx="8" />
      <motion.path variants={draw} custom={2} {...line} strokeWidth={3} d="M104 42 H180" />
      <motion.path variants={draw} custom={3} {...line} stroke="#6B6F76" d="M104 60 H194 M104 74 H186 M104 88 H150" />
      <motion.g variants={settle} custom={4}>
        <g transform="rotate(42 160 92)">
          <rect x="152" y="56" width="14" height="44" rx="3" fill={LIME} stroke={INK} strokeWidth={1.6} />
          <path d="M152 100 L159 114 L166 100 Z" fill="#fff" stroke={INK} strokeWidth={1.6} strokeLinejoin="round" />
        </g>
      </motion.g>
    </Art>
  );
}
