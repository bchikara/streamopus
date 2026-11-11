'use client';

import { motion } from 'framer-motion';
import { Art, FOG, INK, LIME, RED, draw, line, settle } from './art-kit';

/** Eight separate tools pulled into one Cue window. */
export function OneToolArt() {
  const S = { stroke: INK, strokeWidth: 1.6, strokeLinejoin: 'round' as const, strokeLinecap: 'round' as const };
  const tools: { x: number; y: number; icon: React.ReactNode }[] = [
    { x: 20, y: 18, icon: <><rect x="-5" y="-9" width="10" height="16" rx="5" fill="#fff" {...S} /><path d="M-8 2 a8 8 0 0 0 16 0 M0 10 v4" fill="none" {...S} /></> },
    { x: 20, y: 98, icon: <><rect x="-10" y="-7" width="14" height="14" rx="3" fill="#fff" {...S} /><path d="M4 -3 l7 -4 v14 l-7 -4 z" fill="#fff" {...S} /></> },
    { x: 20, y: 178, icon: <><circle cx="-4" cy="5" r="4" fill="#fff" {...S} /><circle cx="6" cy="5" r="4" fill="#fff" {...S} /><path d="M-2 2 L8 -10 M4 2 L-6 -10" {...S} /></> },
    { x: 92, y: 210, icon: <><rect x="-10" y="-9" width="20" height="18" rx="3" fill="#fff" {...S} /><path d="M-10 -3 H10 M-5 -12 v5 M5 -12 v5" {...S} /></> },
    { x: 396, y: 18, icon: <><rect x="-11" y="-6" width="22" height="12" rx="3" fill={FOG} {...S} /><path d="M-6 0 H6" {...S} /></> },
    { x: 396, y: 98, icon: <path d="M-10 0 h3 l2 -7 l3 14 l3 -12 l2 5 h7" fill="none" {...S} /> },
    { x: 396, y: 178, icon: <><circle r="10" fill="#fff" {...S} /><path d="M-10 0 H10 M0 -10 a14 14 0 0 1 0 20 a14 14 0 0 1 0 -20" fill="none" {...S} /></> },
    { x: 324, y: 210, icon: <path d="M-10 8 V-2 M-3 8 V-8 M4 8 V2 M11 8 V-5" {...S} /> },
  ];
  const hub = { x: 208, y: 112 };
  return (
    <Art viewBox="0 0 416 232" label="Eight separate tools for recording, video, editing, scheduling, captions, audio, translation and analytics joining into one Cue window">
      {tools.map((t, i) => (
        <motion.path key={i} variants={settle} custom={1 + i * 0.1} {...line} strokeDasharray="4 6" d={`M${t.x} ${t.y} C ${(t.x + hub.x) / 2} ${t.y}, ${(t.x + hub.x) / 2} ${hub.y}, ${hub.x + (t.x < hub.x ? -80 : 80)} ${hub.y}`} />
      ))}
      {tools.map((t, i) => (
        <motion.g key={i} variants={settle} custom={0.4 + i * 0.08}>
          <circle cx={t.x} cy={t.y} r="17" fill="#fff" stroke={INK} strokeWidth={1.6} />
          <g transform={`translate(${t.x} ${t.y})`}>{t.icon}</g>
        </motion.g>
      ))}
      <motion.rect variants={draw} custom={1.5} {...line} fill="#fff" x={hub.x - 80} y={hub.y - 56} width="160" height="112" rx="12" />
      <motion.g variants={settle} custom={2.5}>
        <path d={`M${hub.x - 80} ${hub.y - 32} H${hub.x + 80}`} {...S} />
        <circle cx={hub.x - 64} cy={hub.y - 44} r="4" fill={RED} />
        <text x={hub.x - 54} y={hub.y - 40} fontSize="12" fontWeight={700} fill={INK} style={{ fontFamily: 'var(--font-tape-display)' }}>Cue</text>
        <rect x={hub.x - 66} y={hub.y - 20} width="80" height="48" rx="5" fill={FOG} {...S} />
        <path d={`M${hub.x - 32} ${hub.y - 4} l12 7 -12 7 z`} fill={INK} />
        <rect x={hub.x + 22} y={hub.y - 20} width="44" height="22" rx="4" fill={LIME} {...S} />
        <rect x={hub.x + 22} y={hub.y + 6} width="44" height="22" rx="4" fill="#fff" {...S} />
        <rect x={hub.x - 66} y={hub.y + 36} width="132" height="6" rx="3" fill={INK} />
      </motion.g>
    </Art>
  );
}

const VB = '0 0 280 190';
const S2 = { stroke: INK, strokeWidth: 1.6, strokeLinejoin: 'round' as const, strokeLinecap: 'round' as const };
const T = { fontFamily: 'var(--font-tape-body)', fill: INK } as const;

/** The connection breaks, the device keeps recording to its own storage. */
export function RecordFirstArt() {
  return (
    <Art viewBox={VB} label="A device keeps recording to its own storage while its connection is cut">
      <motion.rect variants={draw} {...line} fill="#fff" x="30" y="40" width="150" height="104" rx="10" />
      <motion.g variants={settle} custom={0.5}>
        <rect x="40" y="50" width="130" height="84" rx="5" fill={FOG} />
        <circle cx="105" cy="84" r="16" fill="#fff" {...S2} />
        <path d="M77 134 a28 22 0 0 1 56 0" fill="#fff" {...S2} />
        <rect x="48" y="58" width="38" height="16" rx="8" fill={RED} />
        <text x="67" y="70" fontSize="9" fontWeight={700} textAnchor="middle" {...T} fill="#fff">REC</text>
      </motion.g>
      <motion.g variants={settle} custom={1.5}>
        <path d="M208 52 a30 30 0 0 1 44 0 M216 62 a18 18 0 0 1 28 0" fill="none" stroke={RED} strokeWidth={2} strokeLinecap="round" />
        <circle cx="230" cy="72" r="3" fill={RED} />
        <path d="M206 42 L254 84" stroke={RED} strokeWidth={2.4} strokeLinecap="round" />
      </motion.g>
      <motion.g variants={settle} custom={2.5}>
        <rect x="196" y="110" width="66" height="44" rx="8" fill={LIME} {...S2} />
        <rect x="206" y="122" width="46" height="10" rx="3" fill="#fff" {...S2} />
        <circle cx="244" cy="127" r="2" fill={INK} />
        <path d="M214 142 l5 5 10 -10" fill="none" {...S2} strokeWidth={2} />
      </motion.g>
      <motion.path variants={settle} custom={2} {...line} strokeDasharray="4 5" d="M180 112 C 188 112, 190 128, 196 130" />
    </Art>
  );
}

/** A drafted clip waits for a yes: Approve under the pointer, Skip beside it. */
export function YouDecideArt() {
  return (
    <Art viewBox={VB} label="A drafted vertical clip with Approve and Skip buttons, the pointer on Approve">
      <motion.rect variants={draw} {...line} fill={LIME} x="104" y="10" width="72" height="124" rx="10" />
      <motion.g variants={settle} custom={0.8}>
        <path d="M132 58 l18 11 -18 11 z" fill={INK} />
        <rect x="114" y="104" width="52" height="6" rx="3" fill={INK} />
        <rect x="120" y="114" width="40" height="6" rx="3" fill={INK} />
        <path d="M188 18 l2.5 6 6 2.5 -6 2.5 -2.5 6 -2.5 -6 -6 -2.5 6 -2.5 z" fill={INK} />
      </motion.g>
      <motion.g variants={settle} custom={1.8}>
        <rect x="58" y="146" width="80" height="30" rx="15" fill={INK} />
        <path d="M72 161 l5 5 9 -10" fill="none" stroke={LIME} strokeWidth={2.4} strokeLinecap="round" strokeLinejoin="round" />
        <text x="96" y="166" fontSize="12" fontWeight={700} {...T} fill={LIME}>Yes</text>
        <rect x="146" y="146" width="76" height="30" rx="15" fill="#fff" {...S2} />
        <text x="184" y="166" fontSize="11" fontWeight={600} textAnchor="middle" {...T}>Skip</text>
      </motion.g>
      <motion.path variants={settle} custom={2.6} d="M128 170 l0 20 l5 -5 l5 9 l4 -2 l-5 -9 l7 -1 z" fill="#fff" stroke={INK} strokeWidth={1.4} strokeLinejoin="round" />
    </Art>
  );
}

/** Record, clip and post all hang off the same single recording. */
export function OnePlaceArt() {
  const jobs = [{ x: 46, t: 'Record', c: RED }, { x: 140, t: 'Clip', c: LIME }, { x: 234, t: 'Post', c: FOG }];
  return (
    <Art viewBox={VB} label="Record, Clip and Post all connected to the same recording">
      {jobs.map((j, i) => (
        <motion.g key={j.t} variants={settle} custom={0.4 + i * 0.3}>
          <rect x={j.x - 42} y="14" width="84" height="34" rx="17" fill="#fff" {...S2} />
          <circle cx={j.x - 26} cy="31" r="6" fill={j.c} stroke={INK} strokeWidth={1.4} />
          <text x={j.x - 14} y="35.5" fontSize="12" fontWeight={700} {...T}>{j.t}</text>
        </motion.g>
      ))}
      {jobs.map((j, i) => (
        <motion.path key={j.t} variants={draw} custom={1.2 + i * 0.2} {...line} d={`M${j.x} 48 V108`} />
      ))}
      <motion.g variants={settle} custom={2}>
        <rect x="10" y="108" width="260" height="56" rx="4" fill="#2B2E33" />
        <g fill="#fff">{Array.from({ length: 24 }, (_, i) => <rect key={i} x={14 + i * 10.8} y="112" width="5" height="3" rx="1" />)}</g>
        <g fill="#fff">{Array.from({ length: 24 }, (_, i) => <rect key={i} x={14 + i * 10.8} y="157" width="5" height="3" rx="1" />)}</g>
        {[0, 1, 2, 3, 4, 5].map((i) => <rect key={i} x={16 + i * 43} y="120" width="37" height="32" rx="2" fill="#5D6168" />)}
        <rect x="117" y="117" width="46" height="38" rx="3" fill="none" stroke={LIME} strokeWidth={3} />
      </motion.g>
      <motion.text variants={settle} custom={2.5} x="140" y="182" fontSize="11" textAnchor="middle" {...T} fill="#6B6F76">one recording</motion.text>
    </Art>
  );
}

/** Your folder, your lock: the recordings stay yours. */
export function YoursArt() {
  return (
    <Art viewBox={VB} label="A folder of your recordings with a lock that only you hold">
      <motion.path variants={draw} {...line} fill={FOG} d="M40 46 a8 8 0 0 1 8 -8 h46 l14 14 h86 a8 8 0 0 1 8 8 v92 a8 8 0 0 1 -8 8 H48 a8 8 0 0 1 -8 -8 Z" />
      <motion.g variants={settle} custom={1}>
        {[0, 1, 2].map((i) => (
          <g key={i}>
            <rect x={60 + i * 40} y="76" width="30" height="52" rx="5" fill={i === 1 ? LIME : '#fff'} {...S2} />
            <path d={`M${71 + i * 40} 96 l10 6 -10 6 z`} fill={INK} />
          </g>
        ))}
      </motion.g>
      <motion.g variants={settle} custom={2}>
        <path d="M206 98 v-12 a16 16 0 0 1 32 0 v12" fill="none" {...S2} strokeWidth={2.2} />
        <rect x="196" y="96" width="52" height="44" rx="8" fill={LIME} {...S2} />
        <circle cx="222" cy="114" r="5" fill={INK} />
        <path d="M222 118 v10" stroke={INK} strokeWidth={2.4} strokeLinecap="round" />
      </motion.g>
    </Art>
  );
}
