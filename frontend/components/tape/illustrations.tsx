'use client';

import { motion } from 'framer-motion';
import { Art, FILM, FOG, INK, LIME, RED, Sprockets, draw, line, settle } from './art-kit';

/** Worker illustrations (Clipper, Clean-up, Publisher, Engager) and the small studio marks. */

/** Clipper: scissors take one frame out of the tape; it stands up as a vertical cut. */
export function ClipperArt() {
  return (
    <Art viewBox="0 0 280 190" label="Scissors cutting a moment out of a film strip; it becomes a vertical clip">
      <motion.g variants={settle} custom={0}>
        <rect x="8" y="112" width="264" height="46" rx="3" fill={FILM} />
        <Sprockets x={10} y={116} w={260} n={22} />
        <Sprockets x={10} y={151} w={260} n={22} />
        {[0, 1, 2, 4, 5].map((i) => <rect key={i} x={14 + i * 43} y={123} width={37} height={24} rx={2} fill="#5D6168" />)}
        <rect x="186" y="112" width="10" height="46" fill="#fff" />
      </motion.g>
      <motion.g variants={settle} custom={2}>
        <rect x="150" y="10" width="54" height="94" rx="7" fill={LIME} stroke={INK} strokeWidth={1.6} />
        <rect x="158" y="70" width="38" height="5" rx="2.5" fill={INK} />
        <rect x="164" y="80" width="26" height="5" rx="2.5" fill={INK} />
        <path d="M171 34 L185 43 L171 52 Z" fill={INK} />
      </motion.g>
      <motion.path variants={settle} custom={1} {...line} strokeDasharray="3 5" d="M177 110 L177 106" />
      <motion.g variants={settle} custom={1}>
        <path d="M150 140 L191 109 L194 113 Z" fill="#fff" stroke={INK} strokeWidth={1.6} strokeLinejoin="round" />
        <path d="M150 140 L196 124 L195 129 Z" fill="#fff" stroke={INK} strokeWidth={1.6} strokeLinejoin="round" />
        <circle cx="150" cy="140" r="2.2" fill={INK} />
      </motion.g>
      <motion.path variants={draw} custom={2} {...line} d="M150 140 L128 152 M150 140 L134 162" />
      <motion.ellipse variants={draw} custom={2} {...line} fill={LIME} cx="117" cy="152" rx="12" ry="8" transform="rotate(-20 117 152)" />
      <motion.ellipse variants={draw} custom={2} {...line} fill={LIME} cx="128" cy="172" rx="12" ry="8" transform="rotate(-50 128 172)" />
      <motion.circle variants={settle} custom={3} cx="199" cy="118" r="3" fill={RED} />
    </Art>
  );
}

/** Publisher: a week on a wall planner, cuts pinned into their slots. */
export function PublisherArt() {
  const days = ['M', 'T', 'W', 'T', 'F', 'S', 'S'];
  const filled = new Set([1, 2, 4]);
  return (
    <Art viewBox="0 0 280 190" label="A weekly planner with three clips scheduled on Tuesday, Wednesday and Friday">
      <motion.rect variants={draw} custom={0} {...line} fill="#fff" x="12" y="22" width="256" height="150" rx="8" />
      <motion.path variants={draw} custom={1} {...line} d="M12 52 H268" />
      <motion.path variants={draw} custom={0} {...line} d="M52 12 V32 M229 12 V32" />
      {days.map((d, i) => (
        <motion.text key={i} variants={settle} custom={1} x={34 + i * 35.5} y={43} textAnchor="middle" fontSize="11" fontWeight={600} fill={INK}>{d}</motion.text>
      ))}
      {days.map((_, i) => (
        <motion.rect key={i} variants={draw} custom={1 + i * 0.15} {...line} fill={filled.has(i) ? FOG : 'none'} x={20 + i * 35.5} y={62} width={28} height={100} rx={4} />
      ))}
      {[...filled].map((i, k) => (
        <motion.g key={i} variants={settle} custom={3 + k}>
          <rect x={24 + i * 35.5} y={72 + k * 12} width={20} height={36} rx={3} fill={LIME} stroke={INK} strokeWidth={1.4} />
          <path d={`M${31 + i * 35.5} ${86 + k * 12} l7 4 -7 4 z`} fill={INK} />
          <circle cx={34 + i * 35.5} cy={124 + k * 12} r={3} fill={RED} />
        </motion.g>
      ))}
    </Art>
  );
}

/** Engager: a viewer's comment, and a reply Cue drafted, waiting for your OK. */
export function EngagerArt() {
  return (
    <Art viewBox="0 0 280 190" label="A viewer comment and a drafted reply waiting for approval">
      <motion.path variants={draw} custom={0} {...line} fill="#fff" d="M16 22 h170 a10 10 0 0 1 10 10 v42 a10 10 0 0 1 -10 10 h-140 l-18 16 v-16 h-12 a10 10 0 0 1 -10 -10 v-42 a10 10 0 0 1 10 -10 z" />
      <motion.circle variants={settle} custom={1} cx="34" cy="42" r="9" fill={FOG} stroke={INK} strokeWidth={1.4} />
      <motion.path variants={draw} custom={1} {...line} d="M52 40 H160 M52 54 H176 M52 68 H128" />
      <motion.path variants={draw} custom={2} {...line} fill={LIME} d="M94 104 h162 a10 10 0 0 1 10 10 v40 a10 10 0 0 1 -10 10 h-12 v16 l-18 -16 h-132 a10 10 0 0 1 -10 -10 v-40 a10 10 0 0 1 10 -10 z" />
      <motion.path variants={draw} custom={3} {...line} d="M100 124 H230 M100 138 H246 M100 152 H190" />
      <motion.g variants={settle} custom={4}>
        <circle cx="250" cy="98" r="13" fill="#fff" stroke={INK} strokeWidth={1.6} />
        <path d="M243 98 l5 5 9 -10" {...line} />
      </motion.g>
    </Art>
  );
}

/** Clean-up: the same waveform before and after, hum and clicks taken out. */
export function CleanupArt() {
  const before = [6, 18, 4, 22, 30, 8, 26, 3, 40, 12, 28, 6, 34, 20, 3, 24, 10, 38, 6, 16];
  const after = [10, 20, 10, 22, 24, 12, 22, 10, 24, 14, 22, 10, 24, 18, 10, 22, 12, 24, 10, 16];
  const bars = (vals: number[], y: number, fill: string) => vals.map((h, i) => (
    <rect key={i} x={20 + i * 12.5} y={y - h / 2} width={6} height={h} rx={3} fill={fill} />
  ));
  return (
    <Art viewBox="0 0 280 190" label="A noisy waveform above an evened-out, cleaned waveform">
      <motion.g variants={settle} custom={0}>{bars(before, 52, '#9AA0A8')}</motion.g>
      <motion.path variants={draw} custom={1} {...line} d="M140 82 V104 M132 96 l8 8 8 -8" />
      <motion.g variants={settle} custom={2}>{bars(after, 142, INK)}</motion.g>
      <motion.rect variants={draw} custom={2} {...line} stroke={LIME} strokeWidth={3} x="12" y="118" width="256" height="48" rx="8" />
    </Art>
  );
}
