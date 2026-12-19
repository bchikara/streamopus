'use client';

import { motion } from 'framer-motion';
import { Art, FILM, FOG, INK, LIME, RED, Sprockets, draw, line, settle } from './art-kit';

/** "Everything else" illustrations: same 280x190 frame and line as the worker set. */

const VB = '0 0 280 190';
const txt = { fontFamily: 'var(--font-tape-body)', fill: INK } as const;
const S = { stroke: INK, strokeWidth: 1.6, strokeLinejoin: 'round' as const, strokeLinecap: 'round' as const };

/** A frame picking up the brand: logo bug, lime lower third, saved swatches. */
export function BrandKitArt() {
  return (
    <Art viewBox={VB} label="A video frame with a logo, a branded lower third and a saved colour palette">
      <motion.rect variants={draw} {...line} fill={FOG} x="12" y="20" width="196" height="132" rx="8" />
      <motion.g variants={settle} custom={0}>
        <circle cx="148" cy="66" r="20" fill="#fff" {...S} />
        <path d="M112 152 a36 32 0 0 1 72 0" fill="#fff" {...S} />
      </motion.g>
      <motion.g variants={settle} custom={1}>
        <rect x="22" y="112" width="96" height="28" rx="4" fill={LIME} {...S} />
        <rect x="30" y="119" width="58" height="5" rx="2.5" fill={INK} />
        <rect x="30" y="129" width="38" height="4" rx="2" fill={INK} opacity={0.6} />
      </motion.g>
      <motion.g variants={settle} custom={2}>
        <rect x="174" y="30" width="24" height="24" rx="6" fill={INK} />
        <circle cx="186" cy="42" r="4" fill={RED} />
      </motion.g>
      <motion.rect variants={draw} custom={1} {...line} fill="#fff" x="222" y="20" width="46" height="132" rx="8" />
      {[INK, LIME, RED, FOG].map((c, i) => (
        <motion.circle key={c} variants={settle} custom={2 + i * 0.25} cx="245" cy={44 + i * 28} r="10" fill={c} {...S} />
      ))}
    </Art>
  );
}

/** Before and after: a noisy, uneven waveform becomes a clean, even one. */
export function StudioSoundArt() {
  const bars = (y: number, clean: boolean) => Array.from({ length: 30 }, (_, i) => {
    const base = 6 + ((i * 7) % 11) * 2.2;
    const h = clean ? Math.min(30, 10 + ((i * 5) % 7) * 3) : base + (i % 4 === 0 ? 14 : 0);
    return <rect key={i} x={24 + i * 8} y={y - h / 2} width="4" height={h} rx="2" fill={clean ? INK : '#9AA0A8'} />;
  });
  return (
    <Art viewBox={VB} label="A noisy waveform cleaned up into an even, studio-quality one">
      <motion.rect variants={draw} {...line} fill="#fff" x="12" y="14" width="256" height="76" rx="8" />
      <motion.rect variants={draw} custom={0.5} {...line} fill="#fff" x="12" y="100" width="256" height="76" rx="8" />
      <motion.g variants={settle} custom={1}>{bars(52, false)}</motion.g>
      <motion.g variants={settle} custom={1}>
        {[30, 70, 118, 190, 236].map((x) => <circle key={x} cx={x} cy={x % 3 ? 26 : 78} r="2" fill={RED} />)}
      </motion.g>
      <motion.g variants={settle} custom={2}>{bars(138, true)}</motion.g>
      <motion.g variants={settle} custom={3}>
        <rect x="216" y="80" width="44" height="22" rx="11" fill={LIME} {...S} />
        <text x="238" y="95" fontSize="10" fontWeight={700} textAnchor="middle" {...txt}>Clean</text>
      </motion.g>
    </Art>
  );
}

/** Striking a sentence in the transcript closes the same gap in the video. */
export function EditByTextArt() {
  return (
    <Art viewBox={VB} label="A sentence crossed out in the transcript, and the matching piece removed from the video strip">
      <motion.rect variants={draw} {...line} fill="#fff" x="12" y="12" width="256" height="92" rx="8" />
      <motion.path variants={draw} custom={1} {...line} stroke="#9AA0A8" d="M28 34 H220 M28 52 H150" />
      <motion.g variants={settle} custom={1.5}>
        <rect x="156" y="45" width="96" height="14" rx="3" fill={FOG} />
        <path d="M160 52 H248" stroke={RED} strokeWidth={2.2} strokeLinecap="round" />
      </motion.g>
      <motion.path variants={draw} custom={2} {...line} stroke="#9AA0A8" d="M28 70 H236 M28 88 H180" />
      <motion.g variants={settle} custom={2}>
        <rect x="12" y="124" width="256" height="46" rx="3" fill={FILM} />
        <Sprockets x={14} y={128} w={252} n={22} />
        <Sprockets x={14} y={163} w={252} n={22} />
        {[0, 1, 2, 5, 6].map((i) => <rect key={i} x={18 + i * 36} y={135} width={30} height={24} rx={2} fill="#5D6168" />)}
        <rect x="126" y="122" width="64" height="50" rx="3" fill="#fff" stroke={RED} strokeWidth={1.6} strokeDasharray="4 4" />
      </motion.g>
      <motion.path variants={settle} custom={2.5} {...line} strokeDasharray="3 4" d="M204 60 C 214 90, 180 100, 160 120" />
    </Art>
  );
}

/** One clip, captioned and voiced in the languages its audience speaks. */
export function LanguagesArt() {
  const bubbles = [
    { x: 118, y: 18, t: 'Hola' },
    { x: 150, y: 70, t: 'Bonjour' },
    { x: 118, y: 122, t: 'Namaste' },
  ];
  return (
    <Art viewBox={VB} label="A vertical clip with its caption translated into Spanish, French and Hindi">
      <motion.rect variants={draw} {...line} fill={LIME} x="24" y="14" width="80" height="150" rx="10" />
      <motion.g variants={settle} custom={0.5}>
        <path d="M54 66 l20 12 -20 12 z" fill={INK} />
        <rect x="34" y="128" width="60" height="16" rx="4" fill={INK} />
        <text x="64" y="140" fontSize="9.5" fontWeight={700} textAnchor="middle" {...txt} fill="#fff">Hello</text>
      </motion.g>
      {bubbles.map((b, i) => (
        <motion.g key={b.t} variants={settle} custom={1.5 + i * 0.4}>
          <rect x={b.x} y={b.y} width={b.t.length * 9 + 40} height="36" rx="18" fill="#fff" {...S} />
          <circle cx={b.x + 18} cy={b.y + 18} r="8" fill={i === 1 ? LIME : FOG} {...S} />
          <path d={`M${b.x + 15} ${b.y + 15} v6 M${b.x + 18} ${b.y + 13} v10 M${b.x + 21} ${b.y + 15} v6`} {...S} strokeWidth={1.3} />
          <text x={b.x + 32} y={b.y + 23} fontSize="13" fontWeight={600} {...txt}>{b.t}</text>
        </motion.g>
      ))}
      <motion.path variants={settle} custom={1} {...line} strokeDasharray="3 5" d="M104 50 C 110 40, 112 36, 118 36 M104 90 C 124 90, 136 88, 150 88 M104 130 C 110 140, 112 140, 118 140" />
    </Art>
  );
}
