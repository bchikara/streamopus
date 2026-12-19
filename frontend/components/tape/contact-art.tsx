'use client';

import { motion } from 'framer-motion';
import { Art, FOG, INK, LIME, RED, draw, line, settle } from './art-kit';

/** "What happens next" on the contact page, in the worker drawing style. */

const VB = '0 0 280 190';
const S = { stroke: INK, strokeWidth: 1.6, strokeLinejoin: 'round' as const, strokeLinecap: 'round' as const };

/** The message card goes out as a paper plane. */
export function SendArt() {
  return (
    <Art viewBox={VB} label="A message card with a paper plane flying out of it">
      <motion.rect variants={draw} {...line} fill="#fff" x="16" y="70" width="128" height="96" rx="10" />
      <motion.g variants={settle} custom={0.6}>
        <rect x="30" y="86" width="60" height="8" rx="4" fill={INK} />
        <rect x="30" y="104" width="98" height="5" rx="2.5" fill="#9AA0A8" />
        <rect x="30" y="116" width="86" height="5" rx="2.5" fill="#9AA0A8" />
        <rect x="30" y="128" width="64" height="5" rx="2.5" fill="#9AA0A8" />
        <rect x="88" y="142" width="44" height="16" rx="8" fill={INK} />
      </motion.g>
      <motion.path variants={settle} custom={1.4} {...line} strokeDasharray="4 6" d="M138 112 C 170 112, 168 60, 206 52" />
      <motion.g variants={settle} custom={2}>
        <path d="M206 50 L262 22 L238 82 L226 62 Z" fill={LIME} {...S} />
        <path d="M226 62 L262 22 M226 62 L222 80 L238 82" fill="none" {...S} />
      </motion.g>
    </Art>
  );
}

/** A real person on the team, reading your message with the key line marked. */
export function ReadArt() {
  return (
    <Art viewBox={VB} label="A person on the Cue team reading your message on a screen">
      <motion.rect variants={draw} {...line} fill="#fff" x="70" y="14" width="196" height="128" rx="10" />
      <motion.g variants={settle} custom={0.6}>
        <rect x="86" y="30" width="70" height="8" rx="4" fill={INK} />
        <rect x="86" y="50" width="160" height="5" rx="2.5" fill="#9AA0A8" />
        <rect x="82" y="62" width="150" height="15" rx="3" fill={LIME} />
        <rect x="86" y="67" width="140" height="5" rx="2.5" fill={INK} />
        <rect x="86" y="88" width="120" height="5" rx="2.5" fill="#9AA0A8" />
        <rect x="86" y="100" width="90" height="5" rx="2.5" fill="#9AA0A8" />
      </motion.g>
      <motion.path variants={draw} custom={1} {...line} d="M168 142 V156 M140 158 H196" />
      <motion.g variants={settle} custom={1.6}>
        <circle cx="46" cy="110" r="22" fill="#fff" {...S} />
        <path d="M6 186 a40 34 0 0 1 80 0" fill="#fff" {...S} />
        <path d="M24 108 a22 22 0 0 1 44 0 c-10 -8 -32 -8 -44 0 z" fill={INK} {...S} />
        <circle cx="39" cy="112" r="2.2" fill={INK} />
        <circle cx="53" cy="112" r="2.2" fill={INK} />
        <path d="M40 121 q6 5 12 0" fill="none" {...S} />
      </motion.g>
    </Art>
  );
}

/** The reply drops into your inbox, marked new. */
export function ReplyArt() {
  return (
    <Art viewBox={VB} label="A reply from Cue dropping into your inbox tray">
      <motion.g variants={settle} custom={1.2}>
        <rect x="96" y="12" width="96" height="70" rx="8" fill={LIME} {...S} />
        <path d="M96 20 L144 54 L192 20" fill="none" {...S} />
        <circle cx="186" cy="16" r="9" fill={RED} stroke="#fff" strokeWidth={2} />
      </motion.g>
      <motion.path variants={settle} custom={1.6} {...line} strokeDasharray="3 5" d="M144 90 V112" />
      <motion.path variants={draw} {...line} fill={FOG} d="M40 120 H96 l12 18 H180 l12 -18 H248 V170 a8 8 0 0 1 -8 8 H48 a8 8 0 0 1 -8 -8 Z" />
      <motion.path variants={draw} custom={0.5} {...line} d="M40 120 L64 100 H224 L248 120" />
      <motion.g variants={settle} custom={2.2}>
        <circle cx="144" cy="158" r="11" fill={INK} />
        <path d="M139 158 l3.5 3.5 6.5 -7" fill="none" stroke={LIME} strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round" />
      </motion.g>
    </Art>
  );
}
