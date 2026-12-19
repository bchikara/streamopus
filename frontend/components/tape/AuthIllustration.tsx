'use client';

import { motion, useReducedMotion } from 'framer-motion';
import { FILM, INK, LIME, RED } from './art-kit';

/**
 * The account-page illustration: Cue's whole story as one drawing in the
 * worker line style, made to sit on a lime panel. A recording at the top,
 * the tape running through the middle with a moment being cut out, clips
 * lifting off as posts, and the week filling up at the bottom. Gentle
 * looping motion (tape drift, floating clips, a blinking REC) unless the
 * visitor prefers reduced motion.
 */

const S = { stroke: INK, strokeWidth: 2.2, strokeLinejoin: 'round' as const, strokeLinecap: 'round' as const };
const T = { fontFamily: 'var(--font-tape-body)', fill: INK } as const;
const WAVE = [14, 26, 18, 34, 22, 40, 30, 18, 36, 24, 44, 28, 16, 32, 38, 20, 30, 42, 26, 18, 34, 22, 28, 16];

function Float({ children, delay = 0, distance = 7 }: { children: React.ReactNode; delay?: number; distance?: number }) {
  const reduce = useReducedMotion();
  return (
    <motion.g animate={reduce ? undefined : { y: [0, -distance, 0] }} transition={{ duration: 4, delay, repeat: Infinity, ease: 'easeInOut' }}>
      {children}
    </motion.g>
  );
}

function ClipCard({ x, y, rotate, lime = false, caption = 2 }: { x: number; y: number; rotate: number; lime?: boolean; caption?: number }) {
  return (
    <g transform={`translate(${x} ${y}) rotate(${rotate})`}>
      <rect x="-38" y="-66" width="76" height="132" rx="12" fill={lime ? LIME : '#fff'} {...S} />
      <path d="M-9 -22 l22 13 -22 13 z" fill={INK} />
      {Array.from({ length: caption }, (_, i) => (
        <rect key={i} x={-26 + i * 6} y={28 + i * 12} width={52 - i * 12} height="6" rx="3" fill={INK} />
      ))}
    </g>
  );
}

export function AuthIllustration() {
  const reduce = useReducedMotion();
  return (
    <svg viewBox="0 0 600 720" className="h-auto w-full" role="img" aria-label="A recording becomes a strip of tape, a moment is cut out of it, clips lift off as posts and fill a week planner and a phone">
      <defs>
        <clipPath id="auth-strip"><rect x="-20" y="0" width="660" height="78" /></clipPath>
      </defs>

      <Float distance={4}>
        <rect x="56" y="54" width="330" height="196" rx="18" fill="#fff" {...S} />
        <path d="M56 96 H386" {...S} />
        <motion.circle cx="84" cy="75" r="7" fill={RED} animate={reduce ? undefined : { opacity: [1, 0.25, 1] }} transition={{ duration: 1.4, repeat: Infinity }} />
        <text x="100" y="81" fontSize="17" fontWeight={700} {...T}>REC 12:41</text>
        <rect x="300" y="64" width="68" height="22" rx="11" fill="#fff" {...S} strokeWidth={1.8} />
        <text x="334" y="80" fontSize="12" fontWeight={700} textAnchor="middle" {...T}>2 guests</text>
        <rect x="174" y="116" width="96" height="112" rx="8" fill={LIME} opacity={0.9} />
        {WAVE.map((h, i) => (
          <motion.rect
            key={i}
            x={80 + i * 12}
            width="6"
            rx="3"
            fill={INK}
            initial={{ y: 172 - h / 2, height: h }}
            animate={reduce ? undefined : { y: [172 - h / 2, 172 - h * 0.35, 172 - h / 2], height: [h, h * 0.7, h] }}
            transition={{ duration: 1.2 + (i % 5) * 0.15, repeat: Infinity, ease: 'easeInOut' }}
          />
        ))}
      </Float>

      <g transform="translate(0 312) rotate(-9 300 39)">
        <rect x="-20" y="0" width="660" height="78" fill={FILM} />
        <g clipPath="url(#auth-strip)">
          <motion.g animate={reduce ? undefined : { x: [0, -60] }} transition={{ duration: 2.4, repeat: Infinity, ease: 'linear' }}>
            {Array.from({ length: 14 }, (_, i) => (
              <g key={i}>
                <rect x={-20 + i * 60 + 14} y="6" width="14" height="7" rx="2" fill="#fff" />
                <rect x={-20 + i * 60 + 44} y="6" width="14" height="7" rx="2" fill="#fff" />
                <rect x={-20 + i * 60 + 14} y="65" width="14" height="7" rx="2" fill="#fff" />
                <rect x={-20 + i * 60 + 44} y="65" width="14" height="7" rx="2" fill="#fff" />
                <rect x={-20 + i * 60 + 8} y="20" width="48" height="38" rx="3" fill="#5D6168" />
              </g>
            ))}
          </motion.g>
        </g>
        <rect x="246" y="14" width="64" height="50" rx="4" fill={LIME} {...S} strokeWidth={2} />
        <path d="M268 30 l16 9 -16 9 z" fill={INK} />
        <rect x="236" y="-6" width="84" height="90" rx="6" fill="none" stroke={LIME} strokeWidth={4} />
      </g>


      <Float delay={0.2}><ClipCard x={466} y={172} rotate={9} lime caption={2} /></Float>
      <Float delay={1.1} distance={9}><ClipCard x={540} y={300} rotate={-7} caption={3} /></Float>
      <Float delay={0.6}><path d="M430 70 l4 10 10 4 -10 4 -4 10 -4 -10 -10 -4 10 -4 z" fill={INK} /></Float>
      <Float delay={1.6}><path d="M560 128 l3 7 7 3 -7 3 -3 7 -3 -7 -7 -3 7 -3 z" fill={INK} /></Float>

      <Float delay={0.9} distance={5}>
        <rect x="48" y="474" width="314" height="206" rx="18" fill="#fff" {...S} />
        <path d="M48 516 H362" {...S} />
        <path d="M100 462 V488 M310 462 V488" {...S} strokeWidth={3} />
        {['M', 'T', 'W', 'T', 'F', 'S', 'S'].map((d, i) => (
          <text key={i} x={76 + i * 43} y="503" fontSize="15" fontWeight={700} textAnchor="middle" {...T}>{d}</text>
        ))}
        {Array.from({ length: 7 }, (_, i) => {
          const filled = [0, 1, 2, 4].includes(i);
          return (
            <g key={i}>
              <rect x={58 + i * 43} y="530" width="36" height="134" rx="7" fill={filled ? '#EEF0F2' : '#fff'} stroke={INK} strokeWidth={1.8} />
              {filled && (
                <g>
                  <rect x={64 + i * 43} y={544 + (i % 2) * 18} width="24" height="44" rx="5" fill={i === 2 ? LIME : '#fff'} stroke={INK} strokeWidth={1.8} />
                  <path d={`M${72 + i * 43} ${560 + (i % 2) * 18} l9 5 -9 5 z`} fill={INK} />
                  <circle cx={76 + i * 43} cy={608 + (i % 2) * 18} r="4" fill={i === 0 ? LIME : RED} stroke={INK} strokeWidth={1.4} />
                </g>
              )}
            </g>
          );
        })}
      </Float>

      <Float delay={0.3} distance={8}>
        <g transform="rotate(6 470 570)">
          <rect x="392" y="420" width="160" height="290" rx="28" fill="#fff" {...S} />
          <rect x="446" y="434" width="52" height="12" rx="6" fill={INK} />
          <rect x="408" y="462" width="128" height="170" rx="12" fill={LIME} {...S} strokeWidth={1.8} />
          <path d="M462 528 l26 15 -26 15 z" fill={INK} />
          <rect x="420" y="600" width="104" height="8" rx="4" fill={INK} />
          <rect x="408" y="646" width="128" height="40" rx="20" fill={INK} />
          <circle cx="430" cy="666" r="9" fill={LIME} />
          <path d="M425.5 666 l3 3 6 -6.5" fill="none" stroke={INK} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" />
          <text x="448" y="671" fontSize="14" fontWeight={700} {...T} fill="#fff">Posted</text>
          <path d="M520 600 c-4 -6 -14 -4 -12 4 c1 5 12 12 12 12 c0 0 11 -7 12 -12 c2 -8 -8 -10 -12 -4 z" fill={RED} stroke={INK} strokeWidth={1.6} />
        </g>
      </Float>
      <g transform="translate(250 432) rotate(-30)">
        <path d="M0 0 L58 -40 L62 -34 Z" fill="#fff" {...S} />
        <path d="M0 0 L66 -18 L64 -11 Z" fill="#fff" {...S} />
        <circle r="3.5" fill={INK} />
        <path d="M0 0 L-28 14 M0 0 L-18 28" {...S} />
        <ellipse cx="-40" cy="20" rx="17" ry="11" fill={LIME} {...S} transform="rotate(-25 -40 20)" />
        <ellipse cx="-24" cy="42" rx="17" ry="11" fill={LIME} {...S} transform="rotate(-60 -24 42)" />
      </g>
    </svg>
  );
}
