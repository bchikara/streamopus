'use client';

import { motion } from 'framer-motion';
import { Art, FOG, INK, LIME, RED, draw, line, settle } from './art-kit';
import { EPISODE_DURATION } from './episode';

/**
 * Before/after for the studio demo, so the point lands even if nobody
 * presses Record: the same 24 seconds saved by a call recorder (one mixed
 * file from the internet stream, with a hole where Maya froze) and by Cue
 * (each person's own file, complete). The hole and the "still here" mark sit
 * at the same time on both rows so the eye compares them directly.
 */

const GAP = { start: 12, end: 15.5 };
const pct = (s: number) => `${(s / EPISODE_DURATION) * 100}%`;
const LANE_RATIO = `${12 * 256} / 144`;

function Strip({ src, children }: { src: string; children?: React.ReactNode }) {
  return (
    <div className="relative overflow-hidden rounded-[8px] border-2 border-black bg-black">
      <div className="w-full" style={{ aspectRatio: LANE_RATIO, backgroundImage: `url(${src})`, backgroundSize: '100% 100%' }} />
      {children}
    </div>
  );
}

function Tag({ children, tone }: { children: React.ReactNode; tone: 'red' | 'lime' | 'dark' }) {
  const cls = tone === 'red' ? 'bg-[#FF3B1F] text-black' : tone === 'lime' ? 'bg-[#C7F000] text-black' : 'bg-black/70 text-white';
  return <span className={`whitespace-nowrap rounded-full px-2.5 py-0.5 text-[12px] font-medium sm:text-[13px] ${cls}`}>{children}</span>;
}

function CallArt() {
  return (
    <Art viewBox="0 0 120 80" label="A call travelling over the internet" className="!w-24">
      <motion.path variants={draw} {...line} fill="#fff" d="M30 60 a16 16 0 0 1 2 -32 a22 22 0 0 1 42 -6 a18 18 0 0 1 16 38 z" />
      <motion.path variants={draw} custom={1} {...line} stroke={RED} d="M38 46 l10 -8 8 8 10 -10 8 6" />
      <motion.circle variants={settle} custom={2} cx="84" cy="34" r="3" fill={RED} />
    </Art>
  );
}

function DeviceArt() {
  return (
    <Art viewBox="0 0 120 80" label="A laptop and a phone, each recording to its own storage" className="!w-24">
      <motion.rect variants={draw} {...line} fill="#fff" x="12" y="12" width="66" height="42" rx="5" />
      <motion.path variants={draw} custom={1} {...line} fill={FOG} d="M6 54 H84 L88 62 H2 Z" />
      <motion.rect variants={settle} custom={2} x="33" y="23" width="24" height="18" rx="4" fill={LIME} stroke={INK} strokeWidth={1.6} />
      <motion.rect variants={draw} custom={1} {...line} fill="#fff" x="88" y="22" width="26" height="46" rx="5" />
      <motion.rect variants={settle} custom={3} x="94" y="36" width="14" height="12" rx="3" fill={LIME} stroke={INK} strokeWidth={1.4} />
    </Art>
  );
}

function Row({ art, title, body, children }: { art: React.ReactNode; title: string; body: string; children: React.ReactNode }) {
  return (
    <div className="grid gap-5 lg:grid-cols-[260px_minmax(0,1fr)] lg:gap-10">
      <div className="flex gap-4 lg:block">
        {art}
        <div className="lg:mt-3">
          <p className="text-[18px] font-medium">{title}</p>
          <p className="mt-1 text-[15px] leading-relaxed text-[#4A4E55]">{body}</p>
        </div>
      </div>
      <div className="space-y-3 lg:pt-2">{children}</div>
    </div>
  );
}

export function Comparison() {
  const gapBox = { left: pct(GAP.start), width: pct(GAP.end - GAP.start) };
  return (
    <div className="mt-28">
      <h3 className="max-w-[24ch] font-tape-display text-[clamp(1.6rem,3vw,2.5rem)] font-medium leading-[1.05] tracking-[-0.02em] [text-wrap:balance]">
        The same 24 seconds, saved two ways.
      </h3>
      <div className="mt-12 space-y-14">
        <Row art={<CallArt />} title="A call recorder" body="Saves one mixed file of the call, exactly as it came over the internet.">
          <Strip src="/landing/tape/lane-call.jpg">
            <div className="absolute inset-y-0 bg-white" style={{ ...gapBox, backgroundImage: 'repeating-linear-gradient(135deg, #FF3B1F 0 2px, transparent 2px 8px)' }} />
            <span className="absolute left-2 top-2"><Tag tone="dark">Everyone, mixed</Tag></span>
          </Strip>
          <p className="text-[14px] font-medium text-[#C42A14] sm:ml-[var(--at)]" style={{ '--at': `calc(${gapBox.left} - 4px)` } as React.CSSProperties}>
            Maya froze here. 3 seconds lost for good.
          </p>
        </Row>
        <Row art={<DeviceArt />} title="Cue" body="Records each person on their own device, then uploads it whenever the connection allows.">
          <Strip src="/landing/tape/lane-maya.jpg">
            <div className="absolute inset-y-0 rounded-[4px] border-[3px] border-[#C7F000]" style={gapBox} />
            <span className="absolute left-2 top-2"><Tag tone="dark">Maya</Tag></span>
          </Strip>
          <Strip src="/landing/tape/lane-sam.jpg">
            <span className="absolute left-2 top-2"><Tag tone="dark">Sam</Tag></span>
          </Strip>
          <p className="flex flex-wrap items-center gap-2 text-[14px] font-medium sm:ml-[var(--at)]" style={{ '--at': `calc(${gapBox.left} - 4px)` } as React.CSSProperties}>
            <Tag tone="lime">Still recorded</Tag> Both tracks complete, full quality.
          </p>
        </Row>
      </div>
    </div>
  );
}
