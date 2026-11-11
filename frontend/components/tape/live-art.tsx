'use client';

import { motion } from 'framer-motion';
import { Art, FOG, INK, LIME, draw, line, settle } from './art-kit';

/**
 * Illustrations for going live and posting while live, in the same line as
 * the worker set: black 1.6px line, fog and white fills, lime for "Cue did
 * this", red for "live". Signal lines flow continuously (unless reduced
 * motion) so the drawings read as a broadcast in progress, not a diagram.
 */

const txt = { fontFamily: 'var(--font-tape-body)', fill: INK } as const;
const S = { stroke: INK, strokeWidth: 1.6, strokeLinejoin: 'round' as const, strokeLinecap: 'round' as const };

/** Four layout templates; one is picked and the pointer is on it. */
export function LayoutsArt() {
  const head = (cx: number, cy: number, r: number) => (
    <g>
      <circle cx={cx} cy={cy} r={r} fill="#fff" stroke={INK} strokeWidth={1.3} />
      <path d={`M${cx - r * 1.7} ${cy + r * 2.6} a${r * 1.7} ${r * 1.4} 0 0 1 ${r * 3.4} 0`} fill="#fff" stroke={INK} strokeWidth={1.3} />
    </g>
  );
  return (
    <Art viewBox="0 0 300 200" label="Four layout templates: solo, side by side, spotlight and vertical; spotlight is selected">
      <motion.rect variants={draw} custom={0} {...line} fill={FOG} x="12" y="14" width="128" height="78" rx="7" />
      <motion.g variants={settle} custom={0}>{head(76, 46, 13)}</motion.g>

      <motion.rect variants={draw} custom={0.4} {...line} fill={FOG} x="158" y="14" width="128" height="78" rx="7" />
      <motion.path variants={draw} custom={0.8} {...line} d="M222 14 V92" />
      <motion.g variants={settle} custom={0.6}>{head(190, 48, 10)}{head(254, 48, 10)}</motion.g>

      <motion.rect variants={draw} custom={0.8} {...line} fill={LIME} x="12" y="108" width="128" height="78" rx="7" />
      <motion.g variants={settle} custom={1}>
        {head(60, 138, 12)}
        <rect x="96" y="150" width="34" height="26" rx="4" fill="#fff" stroke={INK} strokeWidth={1.3} />
        <circle cx="113" cy="160" r="5" fill={FOG} stroke={INK} strokeWidth={1.2} />
        <rect x="96" y="118" width="34" height="26" rx="4" fill="#fff" stroke={INK} strokeWidth={1.3} />
        <circle cx="113" cy="128" r="5" fill={FOG} stroke={INK} strokeWidth={1.2} />
      </motion.g>

      <motion.rect variants={draw} custom={1.2} {...line} fill={FOG} x="202" y="104" width="46" height="84" rx="7" />
      <motion.g variants={settle} custom={1.4}>{head(225, 126, 8)}{head(225, 158, 8)}</motion.g>

      <motion.g variants={settle} custom={2}>
        <circle cx="134" cy="114" r="10" fill={INK} />
        <path d="M129 114 l3.5 3.5 6.5 -7" fill="none" stroke={LIME} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" />
        <path d="M118 176 l0 20 l5 -5 l5 9 l4 -2 l-5 -9 l7 -1 z" fill="#fff" stroke={INK} strokeWidth={1.4} strokeLinejoin="round" />
      </motion.g>
    </Art>
  );
}

/** Per-platform switches: two on Ask first, one trusted to Autopilot. */
export function AutopilotArt() {
  const rows = [
    { name: 'TikTok', on: false },
    { name: 'Reels', on: false },
    { name: 'Shorts', on: true },
  ];
  return (
    <Art viewBox="0 0 300 200" label="Per-platform switches: TikTok and Reels ask first, Shorts runs on autopilot">
      <motion.rect variants={draw} {...line} fill="#fff" x="12" y="12" width="276" height="176" rx="12" />
      {rows.map((r, i) => (
        <motion.g key={r.name} variants={settle} custom={i * 0.5 + 0.5}>
          <rect x="28" y={30 + i * 52} width="30" height="38" rx="5" fill={r.on ? LIME : FOG} {...S} />
          <path d={`M39 ${42 + i * 52} l9 6 -9 6 z`} fill={INK} />
          <text x="70" y={46 + i * 52} fontSize="13" fontWeight={700} {...txt}>{r.name}</text>
          <text x="70" y={62 + i * 52} fontSize="11" {...txt} fill="#6B6F76">{r.on ? 'Autopilot' : 'Ask me first'}</text>
          <rect x="222" y={36 + i * 52} width="48" height="26" rx="13" fill={r.on ? INK : FOG} {...S} />
          <circle cx={r.on ? 257 : 235} cy={49 + i * 52} r="9" fill={r.on ? LIME : '#fff'} {...S} />
        </motion.g>
      ))}
      {[0, 1].map((i) => (
        <motion.path key={i} variants={draw} custom={1.5} {...line} stroke="#E3E5E8" d={`M28 ${78 + i * 52} H272`} />
      ))}
    </Art>
  );
}
