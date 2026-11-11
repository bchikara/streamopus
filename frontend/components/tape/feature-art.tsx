'use client';

import { motion } from 'framer-motion';
import { Art, FOG, INK, LIME, RED, draw, line, settle } from './art-kit';

/**
 * Studio feature illustrations, drawn at the same scale and in the same line
 * as the worker set so the two sections read as one family.
 */

const VB = '0 0 240 150';
const txt = { fontFamily: 'var(--font-tape-body)', fill: INK } as const;

export function LinkArt() {
  return (
    <Art viewBox={VB} label="A browser window with a join link, a camera preview, a mic check and a Join studio button">
      <motion.rect variants={draw} {...line} fill="#fff" x="10" y="10" width="220" height="128" rx="10" />
      <motion.path variants={draw} custom={1} {...line} d="M10 34 H230" />
      <motion.g variants={settle} custom={0}>
        <circle cx="24" cy="22" r="3.5" fill={RED} /><circle cx="35" cy="22" r="3.5" fill={FOG} /><circle cx="46" cy="22" r="3.5" fill={FOG} />
        <rect x="60" y="16" width="150" height="12" rx="6" fill={FOG} />
        <text x="70" y="25" fontSize="8" {...txt}>cue.so/join/long-way-round</text>
      </motion.g>
      <motion.rect variants={draw} custom={1} {...line} fill={FOG} x="24" y="46" width="96" height="76" rx="7" />
      <motion.g variants={settle} custom={2}>
        <circle cx="72" cy="76" r="13" fill="#fff" stroke={INK} strokeWidth={1.6} />
        <path d="M50 122 a22 18 0 0 1 44 0" fill="#fff" stroke={INK} strokeWidth={1.6} />
      </motion.g>
      <motion.g variants={settle} custom={2}>
        <rect x="136" y="50" width="10" height="16" rx="5" fill="none" stroke={INK} strokeWidth={1.6} />
        <path d="M133 61 a8 8 0 0 0 16 0 M141 69 v4" fill="none" stroke={INK} strokeWidth={1.6} strokeLinecap="round" />
        {[6, 10, 14, 9, 5, 11, 7].map((h, i) => <rect key={i} x={158 + i * 7} y={60 - h / 2} width="4" height={h} rx="2" fill={i < 5 ? LIME : FOG} stroke={INK} strokeWidth={1} />)}
      </motion.g>
      <motion.g variants={settle} custom={3}>
        <rect x="136" y="88" width="82" height="26" rx="13" fill={LIME} stroke={INK} strokeWidth={1.6} />
        <text x="177" y="105" fontSize="10" fontWeight={700} textAnchor="middle" {...txt}>Join studio</text>
      </motion.g>
      <motion.path variants={settle} custom={4} d="M200 104 l0 20 l5 -5 l5 9 l4 -2 l-5 -9 l7 -1 z" fill="#fff" stroke={INK} strokeWidth={1.4} strokeLinejoin="round" />
    </Art>
  );
}

export function TracksArt() {
  const wave = (y: number, seed: number) => Array.from({ length: 22 }, (_, i) => {
    const h = 4 + ((i * 7 + seed * 5) % 13);
    return <rect key={i} x={70 + i * 7.2} y={y - h / 2} width="3.4" height={h} rx="1.7" fill={INK} />;
  });
  return (
    <Art viewBox={VB} label="Three separate tracks: Maya's audio, Sam's audio and a screen share">
      {[0, 1, 2].map((i) => (
        <motion.rect key={i} variants={draw} custom={i} {...line} fill={i === 0 ? LIME : '#fff'} x="58" y={18 + i * 42} width="172" height="30" rx="7" />
      ))}
      {[['M', LIME], ['S', '#fff'], ['', FOG]].map(([l, fill], i) => (
        <motion.g key={i} variants={settle} custom={i}>
          <circle cx="28" cy={33 + i * 42} r="13" fill={fill} stroke={INK} strokeWidth={1.6} />
          {l && <text x="28" y={37 + i * 42} fontSize="11" fontWeight={700} textAnchor="middle" {...txt}>{l}</text>}
          {!l && <rect x="20" y={27 + i * 42} width="16" height="11" rx="2" fill="none" stroke={INK} strokeWidth={1.4} />}
        </motion.g>
      ))}
      <motion.g variants={settle} custom={2}>{wave(33, 1)}{wave(75, 3)}</motion.g>
      <motion.g variants={settle} custom={3}>
        {[0, 1, 2, 3].map((i) => <rect key={i} x={68 + i * 40} y={107} width="34" height="22" rx="3" fill={FOG} stroke={INK} strokeWidth={1.2} />)}
      </motion.g>
    </Art>
  );
}

export function LiveArt() {
  const screens = [16, 62, 108];
  return (
    <Art viewBox={VB} label="The studio streaming live to three platforms at once">
      <motion.rect variants={draw} {...line} fill="#fff" x="18" y="46" width="92" height="62" rx="8" />
      <motion.g variants={settle} custom={0}>
        <circle cx="64" cy="70" r="10" fill={FOG} stroke={INK} strokeWidth={1.4} />
        <path d="M46 104 a18 15 0 0 1 36 0" fill={FOG} stroke={INK} strokeWidth={1.4} />
        <rect x="26" y="38" width="36" height="16" rx="8" fill={RED} />
        <text x="44" y="49" fontSize="8.5" fontWeight={700} textAnchor="middle" {...txt} fill="#fff">LIVE</text>
      </motion.g>
      {screens.map((y, i) => (
        <motion.path key={y} variants={settle} custom={1 + i * 0.4} {...line} strokeDasharray="4 5" d={`M112 77 C 140 77, 140 ${y + 13}, 168 ${y + 13}`} />
      ))}
      {screens.map((y, i) => (
        <motion.g key={y} variants={settle} custom={2 + i}>
          <rect x="168" y={y} width="56" height="26" rx="5" fill={i === 1 ? LIME : '#fff'} stroke={INK} strokeWidth={1.6} />
          {i === 0 && <path d={`M190 ${y + 7} l9 6 -9 6 z`} fill={INK} />}
          {i === 1 && <path d={`M178 ${y + 9} H214 M178 ${y + 17} H204`} {...line} />}
          {i === 2 && <circle cx="196" cy={y + 13} r="6" fill="none" stroke={INK} strokeWidth={1.6} />}
        </motion.g>
      ))}
    </Art>
  );
}

export function PrompterArt() {
  return (
    <Art viewBox={VB} label="A teleprompter mounted under the camera, the current line highlighted">
      <motion.rect variants={draw} custom={0} {...line} fill="#fff" x="40" y="34" width="160" height="106" rx="9" />
      <motion.g variants={settle} custom={0}>
        <rect x="98" y="18" width="44" height="20" rx="6" fill="#fff" stroke={INK} strokeWidth={1.6} />
        <circle cx="120" cy="28" r="5.5" fill={INK} />
        <circle cx="134" cy="24" r="2" fill={RED} />
      </motion.g>
      <motion.path variants={draw} custom={1} {...line} stroke="#9AA0A8" d="M56 54 H162 M56 68 H146" />
      <motion.rect variants={settle} custom={2} x="50" y="78" width="122" height="16" rx="4" fill={LIME} />
      <motion.path variants={draw} custom={2} {...line} d="M56 86 H160" />
      <motion.path variants={draw} custom={3} {...line} stroke="#C9CDD2" d="M56 108 H164 M56 122 H132" />
      <motion.path variants={draw} custom={3} {...line} stroke="#C9CDD2" d="M186 48 V128" />
      <motion.rect variants={settle} custom={3} x="182" y="70" width="8" height="26" rx="4" fill={INK} />
    </Art>
  );
}

export function BackdropArt() {
  return (
    <Art viewBox={VB} label="A person whose messy room on the left is replaced by a clean background on the right">
      <motion.rect variants={draw} {...line} fill="#fff" x="14" y="12" width="212" height="126" rx="9" />
      <motion.rect variants={settle} custom={1} x="120" y="13.5" width="104.5" height="123" fill={LIME} />
      <motion.g variants={settle} custom={1}>
        <rect x="28" y="26" width="40" height="34" rx="2" fill="#fff" stroke={INK} strokeWidth={1.4} />
        <path d="M48 26 V60 M28 43 H68" stroke={INK} strokeWidth={1.2} />
        <path d="M26 96 H76" stroke={INK} strokeWidth={1.6} strokeLinecap="round" />
        <rect x="30" y="80" width="8" height="16" fill={FOG} stroke={INK} strokeWidth={1.2} />
        <rect x="40" y="76" width="7" height="20" fill="#fff" stroke={INK} strokeWidth={1.2} />
        <rect x="49" y="84" width="10" height="12" fill={FOG} stroke={INK} strokeWidth={1.2} />
        <circle cx="200" cy="34" r="10" fill="#fff" opacity={0.5} /><circle cx="176" cy="54" r="6" fill="#fff" opacity={0.4} />
      </motion.g>
      <motion.path variants={settle} custom={1} {...line} strokeDasharray="4 5" d="M120 14 V136" />
      <motion.circle variants={draw} custom={2} {...line} fill="#fff" cx="120" cy="66" r="19" />
      <motion.path variants={draw} custom={2} {...line} fill="#fff" d="M82 137 a38 32 0 0 1 76 0 z" />
    </Art>
  );
}

export function ScreenArt() {
  return (
    <Art viewBox={VB} label="A shared slide with the presenter's camera in a bubble">
      <motion.rect variants={draw} {...line} fill="#fff" x="12" y="10" width="176" height="110" rx="9" />
      <motion.path variants={draw} custom={1} {...line} d="M100 120 V136 M76 138 H124" />
      <motion.path variants={draw} custom={1} {...line} d="M28 30 H110" />
      <motion.g variants={settle} custom={2}>
        {[26, 44, 32, 58, 48].map((h, i) => <rect key={i} x={32 + i * 20} y={102 - h} width="12" height={h} rx="2" fill={i === 3 ? LIME : INK} stroke={INK} strokeWidth={1.2} />)}
      </motion.g>
      <motion.g variants={settle} custom={3}>
        <circle cx="190" cy="104" r="30" fill={FOG} stroke={INK} strokeWidth={1.6} />
        <circle cx="190" cy="96" r="9" fill="#fff" stroke={INK} strokeWidth={1.4} />
        <path d="M174 124 a16 14 0 0 1 32 0" fill="#fff" stroke={INK} strokeWidth={1.4} />
      </motion.g>
    </Art>
  );
}

export const FEATURE_ART = {
  link: LinkArt, tracks: TracksArt, live: LiveArt, prompter: PrompterArt, backdrop: BackdropArt, screen: ScreenArt,
} as const;
