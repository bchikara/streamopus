'use client';

import { motion, useReducedMotion } from 'framer-motion';
import { FOG, INK, LIME, RED } from './art-kit';

/**
 * One drawing per account page, all in the same lime-panel line style as the
 * sign-up story so the set reads as a family: sign in (your studio waiting),
 * forgot password (lock and key), reset (a strong new password), verify email
 * (the letter you are waiting for) and verified (your account, stamped).
 */

const S = { stroke: INK, strokeWidth: 2.2, strokeLinejoin: 'round' as const, strokeLinecap: 'round' as const };
const T = { fontFamily: 'var(--font-tape-body)', fill: INK } as const;

function Float({ children, delay = 0, distance = 7, duration = 4 }: { children: React.ReactNode; delay?: number; distance?: number; duration?: number }) {
  const reduce = useReducedMotion();
  return (
    <motion.g animate={reduce ? undefined : { y: [0, -distance, 0] }} transition={{ duration, delay, repeat: Infinity, ease: 'easeInOut' }}>
      {children}
    </motion.g>
  );
}

function Spark({ x, y, r = 10, delay = 0 }: { x: number; y: number; r?: number; delay?: number }) {
  return (
    <Float delay={delay} distance={5}>
      <path d={`M${x} ${y - r} l${r * 0.3} ${r * 0.7} ${r * 0.7} ${r * 0.3} -${r * 0.7} ${r * 0.3} -${r * 0.3} ${r * 0.7} -${r * 0.3} -${r * 0.7} -${r * 0.7} -${r * 0.3} ${r * 0.7} -${r * 0.3} z`} fill={INK} />
    </Float>
  );
}

function Person({ cx, cy, r, fill = '#fff' }: { cx: number; cy: number; r: number; fill?: string }) {
  return (
    <g>
      <circle cx={cx} cy={cy} r={r} fill={fill} {...S} strokeWidth={1.8} />
      <path d={`M${cx - r * 1.8} ${cy + r * 2.9} a${r * 1.8} ${r * 1.5} 0 0 1 ${r * 3.6} 0`} fill={fill} {...S} strokeWidth={1.8} />
    </g>
  );
}

const SVG = ({ label, children }: { label: string; children: React.ReactNode }) => (
  <svg viewBox="0 0 600 720" className="h-auto w-full" role="img" aria-label={label}>{children}</svg>
);

/** A guest in headphones, inside a call tile. */
function Guest({ x, y, w, h, bg, hair }: { x: number; y: number; w: number; h: number; bg: string; hair: string }) {
  const cx = x + w / 2;
  const cy = y + h * 0.44;
  const r = h * 0.17;
  return (
    <g>
      <rect x={x} y={y} width={w} height={h} rx="14" fill={bg} {...S} />
      <path d={`M${cx - r * 2.3} ${y + h} a${r * 2.3} ${r * 1.9} 0 0 1 ${r * 4.6} 0`} fill="#fff" {...S} />
      <circle cx={cx} cy={cy} r={r} fill="#fff" {...S} />
      <path d={`M${cx - r} ${cy - r * 0.2} a${r} ${r} 0 0 1 ${r * 2} 0 c-${r * 0.6} -${r * 0.5} -${r * 1.4} -${r * 0.5} -${r * 2} 0 z`} fill={hair} {...S} strokeWidth={1.8} />
      <path d={`M${cx - r * 1.25} ${cy + r * 0.1} a${r * 1.25} ${r * 1.3} 0 0 1 ${r * 2.5} 0`} fill="none" {...S} strokeWidth={3} />
      <rect x={cx - r * 1.45} y={cy - r * 0.15} width={r * 0.5} height={r * 0.8} rx={r * 0.2} fill={INK} />
      <rect x={cx + r * 0.95} y={cy - r * 0.15} width={r * 0.5} height={r * 0.8} rx={r * 0.2} fill={INK} />
      <path d={`M${cx - r * 0.35} ${cy + r * 0.35} q${r * 0.35} ${r * 0.3} ${r * 0.7} 0`} fill="none" {...S} strokeWidth={1.6} />
    </g>
  );
}

/** Sign up: invite a guest, they join, you press record, the first clips fan out. */
export function FirstShowArt() {
  const reduce = useReducedMotion();
  return (
    <SVG label="An invite link goes to a guest who joins in headphones, the host presses a big record button, and the first clips fan out">
      <Float distance={6}>
        <g transform="rotate(-6 150 120)">
          <rect x="34" y="70" width="250" height="96" rx="16" fill="#fff" {...S} />
          <path d="M34 118 H284" {...S} strokeDasharray="6 7" />
          <text x="56" y="104" fontSize="16" fontWeight={700} {...T}>You&apos;re invited</text>
          <circle cx="258" cy="96" r="9" fill={RED} />
          <rect x="54" y="132" width="164" height="20" rx="10" fill={FOG} stroke={INK} strokeWidth={1.6} />
          <text x="66" y="147" fontSize="12" fontWeight={600} {...T}>cue.so/join/my-show</text>
          <rect x="228" y="130" width="38" height="24" rx="12" fill={INK} />
          <text x="247" y="147" fontSize="11" fontWeight={700} textAnchor="middle" {...T} fill={LIME}>Copy</text>
        </g>
      </Float>
      <path d="M210 176 C 230 230, 320 210, 360 246" fill="none" stroke={INK} strokeWidth={2.2} strokeDasharray="6 8" strokeLinecap="round" />

      <rect x="64" y="226" width="472" height="330" rx="26" fill="#fff" {...S} strokeWidth={2.6} />
      <path d="M64 276 H536" {...S} />
      <circle cx="94" cy="251" r="7" fill={FOG} stroke={INK} strokeWidth={1.6} />
      <circle cx="116" cy="251" r="7" fill={FOG} stroke={INK} strokeWidth={1.6} />
      <text x="300" y="257" fontSize="16" fontWeight={700} textAnchor="middle" {...T}>My first episode</text>
      <Guest x={88} y={296} w={204} h={150} bg={LIME} hair={INK} />
      <Guest x={308} y={296} w={204} h={150} bg={FOG} hair="#5D6168" />
      <rect x="100" y="420" width="62" height="18" rx="9" fill={INK} />
      <text x="131" y="433" fontSize="11" fontWeight={700} textAnchor="middle" {...T} fill="#fff">You</text>
      <rect x="320" y="420" width="70" height="18" rx="9" fill={INK} />
      <text x="355" y="433" fontSize="11" fontWeight={700} textAnchor="middle" {...T} fill="#fff">Guest</text>

      {/* The ring grows by scale, not by animating `r`: framer-motion writes r="undefined" on the first frame (console error on /signup). Radius 40: 32 -> 52 is 0.8 -> 1.3; the stroke keeps its width. */}
      <motion.circle cx="300" cy="500" r="40" fill="none" stroke={RED} strokeWidth={3} vectorEffect="non-scaling-stroke"
        style={{ transformBox: 'fill-box', transformOrigin: 'center' }}
        initial={reduce ? false : { scale: 0.8, opacity: 0.7 }}
        animate={reduce ? undefined : { scale: [0.8, 1.3], opacity: [0.7, 0] }} transition={{ duration: 1.6, repeat: Infinity, ease: 'easeOut' }} />
      <circle cx="300" cy="500" r="32" fill="#fff" {...S} />
      <circle cx="300" cy="500" r="20" fill={RED} />
      <motion.g animate={reduce ? undefined : { x: [0, -4, 0], y: [0, -4, 0] }} transition={{ duration: 1.6, repeat: Infinity }}>
        <path d="M318 512 l0 40 l10 -10 l10 19 l8 -4 l-10 -19 l14 -2 z" fill="#fff" stroke={INK} strokeWidth={2.2} strokeLinejoin="round" />
      </motion.g>

      <Float delay={0.4} distance={8}>
        <rect x="384" y="150" width="182" height="48" rx="24" fill={INK} />
        <circle cx="410" cy="174" r="12" fill={LIME} />
        <path d="M404 174 l4 4 8 -9" fill="none" stroke={INK} strokeWidth={2.4} strokeLinecap="round" strokeLinejoin="round" />
        <text x="432" y="180" fontSize="16" fontWeight={700} {...T} fill="#fff">Guest joined</text>
      </Float>

      {[{ x: 150, r: -14, c: '#fff', d: 0.2 }, { x: 236, r: -4, c: LIME, d: 0.7 }, { x: 322, r: 7, c: '#fff', d: 1.1 }].map((k) => (
        <Float key={k.x} delay={k.d} distance={9}>
          <g transform={`translate(${k.x + 40} 650) rotate(${k.r})`}>
            <rect x="-34" y="-58" width="68" height="116" rx="12" fill={k.c} {...S} />
            <path d="M-8 -18 l20 12 -20 12 z" fill={INK} />
            <rect x="-22" y="26" width="44" height="6" rx="3" fill={INK} />
            <rect x="-16" y="38" width="32" height="6" rx="3" fill={INK} />
          </g>
        </Float>
      ))}
      <Spark x={540} y={430} r={14} delay={0.5} />
      <Spark x={44} y={600} r={11} delay={1} />
      <Spark x={540} y={640} r={9} delay={0.2} />
    </SVG>
  );
}

/** Forgot password: a lime padlock and a key on its way to it. */
export function LockKeyArt() {
  const reduce = useReducedMotion();
  return (
    <SVG label="A lime padlock with a key moving toward its keyhole, and an envelope carrying the reset link">
      <path d="M210 300 V230 a90 90 0 0 1 180 0 V300" fill="none" stroke={INK} strokeWidth={14} strokeLinecap="round" />
      <path d="M210 300 V230 a90 90 0 0 1 180 0 V300" fill="none" stroke="#fff" strokeWidth={7} strokeLinecap="round" />
      <rect x="150" y="290" width="300" height="250" rx="32" fill={LIME} {...S} strokeWidth={2.6} />
      <circle cx="300" cy="392" r="26" fill={INK} />
      <path d="M290 408 L284 462 H316 L310 408 Z" fill={INK} />
      {[0, 1, 2].map((i) => <path key={i} d={`M176 ${322 + i * 12} h40`} stroke={INK} strokeWidth={2} strokeLinecap="round" opacity={0.25} />)}
      <motion.g
        animate={reduce ? undefined : { x: [0, -26, 0], y: [0, 22, 0] }}
        transition={{ duration: 3.2, repeat: Infinity, ease: 'easeInOut' }}
      >
        <g transform="translate(440 170) rotate(35)">
          <circle cx="0" cy="0" r="44" fill="#fff" {...S} strokeWidth={2.6} />
          <circle cx="0" cy="0" r="16" fill={LIME} {...S} />
          <rect x="40" y="-10" width="120" height="20" rx="6" fill="#fff" {...S} strokeWidth={2.6} />
          <path d="M126 10 v22 h14 v-22 M150 10 v14" fill="#fff" {...S} strokeWidth={2.6} />
        </g>
      </motion.g>
      <Float delay={0.6} distance={8}>
        <g transform="translate(110 610) rotate(-6)">
          <rect x="-70" y="-46" width="140" height="92" rx="12" fill="#fff" {...S} />
          <path d="M-70 -42 L0 8 L70 -42" fill="none" {...S} />
          <circle cx="62" cy="-42" r="14" fill={RED} stroke="#fff" strokeWidth={3} />
        </g>
      </Float>
      <path d="M200 600 C 260 620, 330 600, 380 560" fill="none" stroke={INK} strokeWidth={2} strokeDasharray="6 8" strokeLinecap="round" />
      <Spark x={520} y={360} r={14} delay={0.4} />
      <Spark x={92} y={210} r={11} delay={1.1} />
      <Spark x={500} y={620} r={9} delay={0.2} />
    </SVG>
  );
}

/** Reset password: dots fill the field, the strength meter turns lime, the shield approves. */
export function NewPasswordArt() {
  const reduce = useReducedMotion();
  const cycle = { duration: 4, repeat: Infinity, repeatDelay: 0.6 };
  return (
    <SVG label="A password field filling with dots, a strength meter turning lime, and a shield with a check mark">
      <Float distance={4}>
        <rect x="70" y="170" width="460" height="250" rx="24" fill="#fff" {...S} />
        <rect x="102" y="204" width="130" height="14" rx="7" fill={INK} />
        <rect x="102" y="238" width="396" height="70" rx="16" fill="#fff" {...S} />
        {Array.from({ length: 9 }, (_, i) => (
          <motion.circle
            key={i}
            cx={134 + i * 30}
            cy="273"
            r="8"
            fill={INK}
            initial={{ opacity: reduce ? 1 : 0 }}
            animate={reduce ? undefined : { opacity: [0, 0, 1, 1, 0] }}
            transition={{ ...cycle, times: [0, i * 0.06, i * 0.06 + 0.02, 0.92, 1] }}
          />
        ))}
        <g transform="translate(466 273)"><path d="M-16 0 c8 -12 24 -12 32 0 c-8 12 -24 12 -32 0 z" fill="none" {...S} /><circle r="5" fill={INK} /></g>
        {[0, 1, 2, 3].map((i) => (
          <motion.rect
            key={i}
            x={102 + i * 102}
            y="336"
            width="90"
            height="14"
            rx="7"
            stroke={INK}
            strokeWidth={1.8}
            initial={{ fill: reduce ? LIME : FOG }}
            animate={reduce ? undefined : { fill: [FOG, FOG, LIME, LIME, FOG] }}
            transition={{ ...cycle, times: [0, 0.2 + i * 0.12, 0.22 + i * 0.12, 0.92, 1] }}
          />
        ))}
        <text x="102" y="388" fontSize="17" fontWeight={700} {...T}>Strong password</text>
      </Float>
      <Float delay={0.7} distance={9}>
        <path d="M300 470 L400 506 V584 C400 640 356 676 300 696 C244 676 200 640 200 584 V506 Z" fill={LIME} {...S} strokeWidth={2.6} />
        <path d="M262 584 l26 26 50 -54" fill="none" stroke={INK} strokeWidth={10} strokeLinecap="round" strokeLinejoin="round" />
      </Float>
      <Float delay={1.3}><g transform="translate(110 560)"><rect x="-38" y="-10" width="76" height="62" rx="12" fill="#fff" {...S} /><path d="M-22 -10 v-16 a22 22 0 0 1 44 0" fill="none" {...S} /><circle cy="20" r="7" fill={INK} /></g></Float>
      <Spark x={520} y={120} r={14} />
      <Spark x={96} y={110} r={10} delay={0.9} />
      <Spark x={500} y={600} r={11} delay={0.4} />
    </SVG>
  );
}

/** Verify email: the confirmation letter rising out of an open envelope. */
export function LetterArt() {
  return (
    <SVG label="An open envelope with a letter rising out of it that holds a Confirm email button">
      <path d="M90 360 L300 210 L510 360" fill={FOG} {...S} />
      <Float distance={14} duration={3.6}>
        <rect x="150" y="130" width="300" height="330" rx="18" fill="#fff" {...S} />
        <circle cx="186" cy="168" r="10" fill={RED} />
        <rect x="206" y="160" width="90" height="16" rx="8" fill={INK} />
        <rect x="180" y="210" width="210" height="12" rx="6" fill="#9AA0A8" />
        <rect x="180" y="234" width="170" height="12" rx="6" fill="#9AA0A8" />
        <rect x="180" y="276" width="240" height="56" rx="28" fill={LIME} {...S} />
        <text x="300" y="311" fontSize="19" fontWeight={700} textAnchor="middle" {...T}>Confirm email</text>
      </Float>
      <path d="M90 360 V600 a14 14 0 0 0 14 14 H496 a14 14 0 0 0 14 -14 V360 L300 500 Z" fill="#fff" {...S} />
      <path d="M90 614 L250 470 M510 614 L350 470" fill="none" {...S} />
      <Float delay={0.4} distance={6}>
        <circle cx="500" cy="356" r="26" fill={RED} stroke={INK} strokeWidth={2.2} />
        <text x="500" y="364" fontSize="22" fontWeight={700} textAnchor="middle" {...T} fill="#fff">1</text>
      </Float>
      <Spark x={110} y={150} r={14} delay={0.6} />
      <Spark x={520} y={140} r={10} />
      <Spark x={300} y={680} r={9} delay={1.2} />
    </SVG>
  );
}

/** Verified: your account card with a lime seal stamped on it. */
export function VerifiedArt() {
  const reduce = useReducedMotion();
  const teeth = Array.from({ length: 24 }, (_, i) => {
    const a = (i / 24) * Math.PI * 2;
    const r = i % 2 ? 96 : 110;
    return `${Math.cos(a) * r},${Math.sin(a) * r}`;
  }).join(' ');
  return (
    <SVG label="An account card with a lime verified seal stamped on its corner, and confetti around it">
      <Float distance={4}>
        <rect x="70" y="200" width="420" height="270" rx="24" fill="#fff" {...S} />
        <rect x="70" y="200" width="420" height="64" rx="24" fill={FOG} {...S} />
        <path d="M70 250 H490" stroke={FOG} strokeWidth={6} />
        <circle cx="160" cy="350" r="52" fill={FOG} {...S} />
        <Person cx={160} cy={334} r={18} />
        <rect x="240" y="312" width="190" height="18" rx="9" fill={INK} />
        <rect x="240" y="346" width="150" height="12" rx="6" fill="#9AA0A8" />
        <rect x="240" y="372" width="120" height="12" rx="6" fill="#9AA0A8" />
      </Float>
      <motion.g
        initial={{ scale: reduce ? 1 : 1.6, opacity: reduce ? 1 : 0, rotate: -12 }}
        animate={{ scale: 1, opacity: 1, rotate: -12 }}
        transition={{ type: 'spring', stiffness: 260, damping: 14, delay: 0.3 }}
        style={{ transformOrigin: '440px 470px' }}
      >
        <polygon points={teeth} transform="translate(440 470)" fill={LIME} {...S} strokeWidth={2.6} />
        <circle cx="440" cy="470" r="70" fill="none" {...S} strokeDasharray="4 7" />
        <path d="M404 470 l24 24 48 -52" fill="none" stroke={INK} strokeWidth={11} strokeLinecap="round" strokeLinejoin="round" />
      </motion.g>
      {[[110, 130, LIME], [520, 150, RED], [90, 560, RED], [250, 600, LIME], [540, 640, INK], [300, 120, INK]].map(([x, y, c], i) => (
        <Float key={i} delay={i * 0.3} distance={10}>
          <rect x={x as number} y={y as number} width="18" height="10" rx="3" fill={c as string} stroke={INK} strokeWidth={1.6} transform={`rotate(${i * 35} ${x} ${y})`} />
        </Float>
      ))}
      <Spark x={540} y={360} r={13} delay={0.5} />
    </SVG>
  );
}
