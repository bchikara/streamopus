'use client';

import { motion } from 'framer-motion';
import { Art, FOG, INK, LIME, RED, draw, line, settle } from './art-kit';
import { EPISODE_DURATION, timecode } from './episode';

/**
 * Before/after for the studio demo, so the point lands even if nobody
 * presses Record: the same 24 seconds saved by a call recorder (one mixed
 * file from the internet stream, with a hole where Maya froze) and by Cue
 * (each person's own file, complete). The hole and the "still here" mark sit
 * at the same time on both rows so the eye compares them directly.
 *
 * Below md the strips zoom to the eight seconds around the drop (the way
 * Descript and Riverside crop their timelines on a phone) so each frame stays
 * readable, with the window's times written under the first strip; the
 * picture moves inline with the heading (Linear's mobile feature rows) so
 * the text runs full width instead of beside a column of empty space.
 */

const GAP = { start: 12, end: 15.5 };
const FRAMES = 12;
const FRAME_S = EPISODE_DURATION / FRAMES;
/** The phone window: frames 4-7, about 0:08 to 0:16, with the gap in its right half clear of the name tags. */
const WIN = { first: 4, count: 4 };
const WIN_START = WIN.first * FRAME_S;
const FROM = timecode(Math.round(WIN_START));
const WIN_END = (WIN.first + WIN.count) * FRAME_S;
const TO = timecode(Math.round(WIN_END));

const full = (s: number) => `${(s / EPISODE_DURATION) * 100}%`;
const zoom = (s: number) => `${((s - WIN_START) / (WIN_END - WIN_START)) * 100}%`;

/** Gap position as CSS variables: the phone window first, the whole strip from md. */
const GAP_VARS = {
  '--gl-m': zoom(GAP.start), '--gw-m': zoom(WIN_START + GAP.end - GAP.start),
  '--gl': full(GAP.start), '--gw': full(GAP.end - GAP.start),
} as React.CSSProperties;
const GAP_BOX = 'absolute inset-y-0 left-[var(--gl-m)] w-[var(--gw-m)] md:left-[var(--gl)] md:w-[var(--gw)]';

const STRIP_VARS = {
  '--ar-m': `${WIN.count * 256} / 144`, '--bs-m': `${(FRAMES / WIN.count) * 100}% 100%`,
  '--bp-m': `${(WIN.first / (FRAMES - WIN.count)) * 100}% 0`,
  '--ar': `${FRAMES * 256} / 144`,
} as React.CSSProperties;

function Strip({ src, children }: { src: string; children?: React.ReactNode }) {
  return (
    <div className="relative overflow-hidden rounded-[8px] border-2 border-black bg-black" style={{ ...STRIP_VARS, ...GAP_VARS }}>
      <div
        className="w-full bg-no-repeat [aspect-ratio:var(--ar-m)] [background-position:var(--bp-m)] [background-size:var(--bs-m)] md:[aspect-ratio:var(--ar)] md:[background-position:0_0] md:[background-size:100%_100%]"
        style={{ backgroundImage: `url(${src})` }}
      />
      {children}
    </div>
  );
}

/** The window's times, under the first strip on phones only. */
function WindowTimes() {
  return (
    <p className="flex justify-between text-[12px] tabular-nums text-[#6B6F76] md:hidden" aria-hidden>
      <span>{FROM}</span><span>{TO}</span>
    </p>
  );
}

function Tag({ children, tone }: { children: React.ReactNode; tone: 'red' | 'lime' | 'dark' }) {
  const cls = tone === 'red' ? 'bg-[#FF3B1F] text-black' : tone === 'lime' ? 'bg-[#C7F000] text-black' : 'bg-black/70 text-white';
  return <span className={`whitespace-nowrap rounded-full px-2.5 py-0.5 text-[12px] font-medium sm:text-[13px] ${cls}`}>{children}</span>;
}

const ART = '!w-14 shrink-0 lg:!w-24';

function CallArt() {
  return (
    <Art viewBox="0 0 120 80" label="A call travelling over the internet" className={ART}>
      <motion.path variants={draw} {...line} fill="#fff" d="M30 60 a16 16 0 0 1 2 -32 a22 22 0 0 1 42 -6 a18 18 0 0 1 16 38 z" />
      <motion.path variants={draw} custom={1} {...line} stroke={RED} d="M38 46 l10 -8 8 8 10 -10 8 6" />
      <motion.circle variants={settle} custom={2} cx="84" cy="34" r="3" fill={RED} />
    </Art>
  );
}

function DeviceArt() {
  return (
    <Art viewBox="0 0 120 80" label="A laptop and a phone, each recording to its own storage" className={ART}>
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
    <div className="grid gap-4 lg:grid-cols-[260px_minmax(0,1fr)] lg:gap-10">
      <div>
        <div className="flex items-center gap-3 lg:block">
          {art}
          <p className="text-[18px] font-medium lg:mt-3">{title}</p>
        </div>
        <p className="mt-1.5 max-w-[52ch] text-[15px] leading-relaxed text-[#4A4E55] lg:mt-1">{body}</p>
      </div>
      <div className="space-y-2.5 lg:space-y-3 lg:pt-2">{children}</div>
    </div>
  );
}

const AT_GAP = 'md:ml-[var(--at)]';

export function Comparison() {
  const atGap = { '--at': `calc(${full(GAP.start)} - 4px)` } as React.CSSProperties;
  return (
    <div className="mt-20 sm:mt-28">
      <h3 className="max-w-[24ch] font-tape-display text-[clamp(1.6rem,3vw,2.5rem)] font-medium leading-[1.05] tracking-[-0.02em] [text-wrap:balance]">
        The same 24 seconds, saved two ways.
      </h3>
      <div className="mt-8 space-y-12 sm:mt-12 sm:space-y-14">
        <Row art={<CallArt />} title="A call recorder" body="Saves one mixed file of the call, exactly as it came over the internet.">
          <Strip src="/landing/tape/lane-call.jpg">
            <div className={`${GAP_BOX} bg-white`} style={{ backgroundImage: 'repeating-linear-gradient(135deg, #FF3B1F 0 2px, transparent 2px 8px)' }} />
            <span className="absolute left-2 top-2"><Tag tone="dark">Everyone, mixed</Tag></span>
          </Strip>
          <WindowTimes />
          <p className={`text-[14px] font-medium text-[#C42A14] ${AT_GAP}`} style={atGap}>
            Maya froze here. 3 seconds lost for good.
          </p>
        </Row>
        <Row art={<DeviceArt />} title="Cue" body="Records each person on their own device, then uploads it whenever the connection allows.">
          <Strip src="/landing/tape/lane-maya.jpg">
            <div className={`${GAP_BOX} rounded-[4px] border-[3px] border-[#C7F000]`} />
            <span className="absolute left-2 top-2"><Tag tone="dark">Maya</Tag></span>
          </Strip>
          <Strip src="/landing/tape/lane-sam.jpg">
            <span className="absolute left-2 top-2"><Tag tone="dark">Sam</Tag></span>
          </Strip>
          <WindowTimes />
          <p className={`flex flex-wrap items-center gap-2 text-[14px] font-medium ${AT_GAP}`} style={atGap}>
            <Tag tone="lime">Still recorded</Tag> Both tracks complete, full quality.
          </p>
        </Row>
      </div>
    </div>
  );
}
