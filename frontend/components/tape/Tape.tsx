'use client';

import { useRef } from 'react';
import { motion, useMotionValueEvent, useTransform, type MotionValue } from 'framer-motion';
import { FOCUS } from './ui';
import { EPISODE_DURATION, EPISODE_SRC, PEAKS, STRIP_FRAMES, timecode } from './episode';

/**
 * The tape: one episode laid out left to right as a film strip with its
 * waveform, the way an editor sees it. It is the single bold element of the
 * landing page, so it carries real data (frames sampled once a second, peaks
 * measured from the spoken transcript) rather than decoration.
 *
 * Time is a MotionValue so the playhead moves without re-rendering React:
 * the hero drives it from the playing video, the clip section from scroll.
 */

export interface TapeRegion {
  start: number;
  end: number;
  /** 0 = not selected, 1 = selected. Lets a parent light regions up in turn. */
  selected: MotionValue<number>;
}

interface TapeProps {
  time: MotionValue<number>;
  regions?: readonly TapeRegion[];
  onSeek?: (seconds: number) => void;
  label?: string;
}

const pct = (seconds: number) => `${(seconds / EPISODE_DURATION) * 100}%`;
const RULER_STEP = 4;

function Ruler() {
  const marks = Array.from({ length: Math.floor(EPISODE_DURATION / RULER_STEP) + 1 }, (_, i) => i * RULER_STEP);
  return (
    <div className="relative h-6 text-[11px] tabular-nums text-[#6B6F76]">
      {marks.map((s) => (
        <span key={s} className="absolute bottom-1.5 -translate-x-1/2 first:translate-x-0" style={{ left: pct(s) }}>
          {timecode(s)}
        </span>
      ))}
    </div>
  );
}

/** Sprocket holes: the detail that makes it read as film, not a progress bar. */
const SPROCKETS = 'repeating-linear-gradient(90deg, rgba(255,255,255,0.75) 0 5px, transparent 5px 13px)';

function Film() {
  return (
    <div className="bg-black py-[5px]">
      <div className="mx-[2px] h-[3px]" style={{ backgroundImage: SPROCKETS }} />
      <div
        className="my-[5px] w-full bg-[#1a1a1a]"
        style={{
          aspectRatio: `${STRIP_FRAMES * 192} / 108`,
          backgroundImage: `url(${EPISODE_SRC.strip})`,
          backgroundSize: '100% 100%',
        }}
      />
      <div className="mx-[2px] h-[3px]" style={{ backgroundImage: SPROCKETS }} />
    </div>
  );
}

function Waveform() {
  const w = PEAKS.length;
  return (
    <svg viewBox={`0 0 ${w} 40`} preserveAspectRatio="none" className="block h-12 w-full" aria-hidden>
      {PEAKS.map((p, i) => {
        const h = Math.max(0.6, p * 38);
        return <rect key={i} x={i + 0.18} y={20 - h / 2} width={0.64} height={h} fill="#000" />;
      })}
    </svg>
  );
}

function Region({ region }: { region: TapeRegion }) {
  const fill = useTransform(region.selected, [0, 1], ['rgba(199,240,0,0)', 'rgba(199,240,0,0.14)']);
  const ring = useTransform(region.selected, [0, 1], ['rgba(199,240,0,0)', 'rgba(199,240,0,1)']);
  return (
    <motion.div
      aria-hidden
      className="pointer-events-none absolute inset-y-0 rounded-[3px] border-[3px]"
      style={{ left: pct(region.start), width: pct(region.end - region.start), backgroundColor: fill, borderColor: ring }}
    />
  );
}

function Playhead({ time }: { time: MotionValue<number> }) {
  const left = useTransform(time, (t) => pct(Math.min(EPISODE_DURATION, Math.max(0, t))));
  return (
    <motion.div aria-hidden className="pointer-events-none absolute -top-1 bottom-0 w-0" style={{ left }}>
      <div className="absolute -left-[5px] top-0 h-[10px] w-[10px] rounded-[2px] bg-[#FF3B1F]" />
      <div className="absolute -left-px top-0 h-full w-[2px] bg-[#FF3B1F]" />
    </motion.div>
  );
}

/** Arrow keys move a second, Page keys five, Home and End jump to the ends (WAI-ARIA slider). */
const STEP: Record<string, (t: number) => number> = {
  ArrowLeft: (t) => t - 1, ArrowDown: (t) => t - 1, ArrowRight: (t) => t + 1, ArrowUp: (t) => t + 1,
  PageDown: (t) => t - 5, PageUp: (t) => t + 5, Home: () => 0, End: () => EPISODE_DURATION,
};

export function Tape({ time, regions = [], onSeek, label = 'Episode timeline' }: TapeProps) {
  const track = useRef<HTMLDivElement>(null);
  // The slider's value follows playback without re-rendering: written straight onto the element.
  useMotionValueEvent(time, 'change', (t) => {
    const el = track.current;
    if (!el || !onSeek) return;
    const now = String(Math.round(t));
    if (el.getAttribute('aria-valuenow') === now) return;
    el.setAttribute('aria-valuenow', now);
    el.setAttribute('aria-valuetext', `${timecode(t)} of ${timecode(EPISODE_DURATION)}`);
  });
  const seek = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!onSeek) return;
    const box = e.currentTarget.getBoundingClientRect();
    onSeek(((e.clientX - box.left) / box.width) * EPISODE_DURATION);
  };
  const key = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const step = STEP[e.key];
    if (!onSeek || !step) return;
    e.preventDefault();
    onSeek(step(time.get()));
  };

  return (
    <div className="select-none">
      <Ruler />
      <div
        ref={track}
        role={onSeek ? 'slider' : 'img'}
        aria-label={label}
        tabIndex={onSeek ? 0 : undefined}
        aria-valuemin={onSeek ? 0 : undefined}
        aria-valuemax={onSeek ? Math.round(EPISODE_DURATION) : undefined}
        aria-valuenow={onSeek ? 0 : undefined}
        aria-valuetext={onSeek ? `${timecode(0)} of ${timecode(EPISODE_DURATION)}` : undefined}
        className={`relative ${onSeek ? `cursor-col-resize rounded-[4px] ${FOCUS}` : ''}`}
        onPointerDown={seek}
        onKeyDown={key}
      >
        <Film />
        <div className="relative pt-2">
          <Waveform />
        </div>
        {regions.map((r) => <Region key={r.start} region={r} />)}
        <Playhead time={time} />
      </div>
    </div>
  );
}
