'use client';

import { useRef } from 'react';
import {
  motion, useMotionValue, useReducedMotion, useScroll, useTransform, type MotionValue,
} from 'framer-motion';
import { Tape, type TapeRegion } from './Tape';
import { InViewVideo } from './InViewVideo';
import { CLIPS, EPISODE_DURATION, timecode, type Clip } from './episode';

/**
 * The page's one orchestrated moment. Scrolling runs the playhead across the
 * episode; as it passes each moment the region is selected, then that moment
 * lifts out as a vertical cut with captions and lands on a scheduled slot.
 * It is the product's own pipeline (find, cut, schedule) shown on the same
 * footage the visitor just watched in the hero, so nothing here is invented.
 *
 * Reduced motion: no pinning, the finished state is shown as a still.
 */

// Scroll budget: the playhead sweeps the tape; each cut fills its phone the moment the
// playhead passes it (owner: the green moment and its phone should go together), then
// lands on its day.
const SWEEP_END = 0.78;
const RISE = 0.05;
const SCHEDULE_AFTER = 0.04;

const clipEndProgress = (clip: Clip) => (clip.end / EPISODE_DURATION) * SWEEP_END;
const riseAt = (i: number) => clipEndProgress(CLIPS[i]) + 0.005;
const scheduleAt = (i: number) => riseAt(i) + RISE + SCHEDULE_AFTER;

export function ClipSequence() {
  const reduce = useReducedMotion();
  const ref = useRef<HTMLElement>(null);
  const { scrollYProgress } = useScroll({ target: ref, offset: ['start start', 'end end'] });
  const finished = useMotionValue(1);
  const progress = reduce ? finished : scrollYProgress;

  return (
    <section ref={ref} id="clips" className={reduce ? 'py-24' : 'relative h-[300vh]'} aria-labelledby="clips-title">
      <div className={reduce ? '' : 'sticky top-0 flex h-[100svh] flex-col justify-center overflow-hidden py-8'}>
        <div className="mx-auto w-full max-w-[1280px] px-5 sm:px-8">
          <div className="grid gap-4 lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)] lg:items-end lg:gap-20">
            <h2 id="clips-title" className="max-w-[18ch] font-tape-display [text-wrap:balance] text-[clamp(1.9rem,3.6vw,3.25rem)] font-medium leading-[1.02] tracking-[-0.025em]">
              Cue watches the whole episode so you don&apos;t have to.
            </h2>
            <p className="max-w-[52ch] text-[16px] leading-relaxed text-[#4A4E55] sm:text-[17px]">
              It reads the transcript, finds the moments that stand on their own, and cuts each one for the
              feed it&apos;s going to: framed on whoever is talking, captioned, and on a schedule.
            </p>
          </div>
          <SequenceTape progress={progress} />
          <div className="mt-6 grid items-start gap-8 lg:mt-8 lg:grid-cols-[minmax(0,4fr)_minmax(0,7fr)] lg:gap-16">
            <WeekPlan progress={progress} />
            <div className="mx-auto grid w-[min(100%,calc(3*min(44svh,440px)*9/16+3rem))] grid-cols-3 gap-3 sm:gap-6 lg:mx-0 lg:justify-self-end">
              {CLIPS.map((clip, i) => (
                <Cut key={clip.video} clip={clip} index={i} progress={progress} still={!!reduce} />
              ))}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}

const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'] as const;
const CLIP_DAY = ['Tue', 'Wed', 'Fri'] as const;

/** The week filling up as each cut is scheduled: same motion values as the phones. */
function WeekPlan({ progress }: { progress: MotionValue<number> }) {
  return (
    <div className="hidden rounded-[14px] border-2 border-black bg-white p-4 lg:block">
      <p className="text-[15px] font-semibold">This week</p>
      <ul className="mt-3 divide-y divide-[#E3E5E8]">
        {DAYS.map((d) => {
          const i = CLIP_DAY.indexOf(d as (typeof CLIP_DAY)[number]);
          return <DayRow key={d} day={d} clip={i >= 0 ? CLIPS[i] : null} index={i} progress={progress} />;
        })}
      </ul>
    </div>
  );
}

function DayRow({ day, clip, index, progress }: { day: string; clip: Clip | null; index: number; progress: MotionValue<number> }) {
  const at = scheduleAt(Math.max(0, index));
  const shown = useTransform(progress, [at, at + 0.04], [0, 1], { clamp: true });
  const open = useTransform(shown, [0, 1], [1, 0]);
  return (
    <li className="flex items-center gap-3 py-2.5 text-[14px]">
      <span className="w-9 font-medium">{day}</span>
      {clip ? (
        <span className="relative flex h-7 min-w-0 flex-1 items-center">
          <motion.span style={{ opacity: open }} className="absolute inset-0 flex items-center rounded-[6px] border border-dashed border-[#9AA0A8] px-2 text-[13px] text-[#6B6F76]">
            Open slot, {clip.when.split(', ')[1]}
          </motion.span>
          <motion.span style={{ opacity: shown }} className="flex min-w-0 flex-1 items-center gap-2">
            <span className="h-7 w-[16px] shrink-0 rounded-[3px] border-[1.5px] border-black bg-[#C7F000]" />
            <span className="truncate">{clip.platform}</span>
            <span className="ml-auto shrink-0 tabular-nums text-[#6B6F76]">{clip.when.split(', ')[1]}</span>
          </motion.span>
        </span>
      ) : (
        <span className="h-px flex-1 border-t border-dashed border-[#C9CDD2]" />
      )}
    </li>
  );
}

function SequenceTape({ progress }: { progress: MotionValue<number> }) {
  const time = useTransform(progress, [0, SWEEP_END], [0, EPISODE_DURATION], { clamp: true });
  const s0 = useTransform(progress, [clipEndProgress(CLIPS[0]) - 0.03, clipEndProgress(CLIPS[0])], [0, 1]);
  const s1 = useTransform(progress, [clipEndProgress(CLIPS[1]) - 0.03, clipEndProgress(CLIPS[1])], [0, 1]);
  const s2 = useTransform(progress, [clipEndProgress(CLIPS[2]) - 0.03, clipEndProgress(CLIPS[2])], [0, 1]);
  const regions: TapeRegion[] = [
    { start: CLIPS[0].start, end: CLIPS[0].end, selected: s0 },
    { start: CLIPS[1].start, end: CLIPS[1].end, selected: s1 },
    { start: CLIPS[2].start, end: CLIPS[2].end, selected: s2 },
  ];
  return (
    <div className="mt-6 lg:mt-8">
      <Tape time={time} regions={regions} label="The episode with three moments selected" />
    </div>
  );
}

interface CutProps {
  clip: Clip;
  index: number;
  progress: MotionValue<number>;
  still: boolean;
}

/**
 * The phone is on screen from the start, empty and waiting, so the section
 * never opens blank. The cut slides into it once the playhead has found it.
 */
function Cut({ clip, index, progress, still }: CutProps) {
  const rise = riseAt(index);
  const lift = useTransform(progress, [rise, rise + RISE], [0, 1], { clamp: true });
  const y = useTransform(lift, [0, 1], ['12%', '0%']);
  // A quick swap, never both at once: the placeholder is gone before the cut shows through.
  const waiting = useTransform(lift, [0, 0.12], [1, 0], { clamp: true });
  const shown = useTransform(lift, [0.1, 0.3], [0, 1], { clamp: true });
  const at = scheduleAt(index);
  const scheduled = useTransform(progress, [at, at + 0.04], [0, 1], { clamp: true });

  return (
    <div>
      <figure className="rounded-[22px] border-2 border-black bg-white p-1.5">
        <div className="relative overflow-hidden rounded-[15px] bg-[#EEF0F2]" style={{ aspectRatio: '9 / 16' }}>
          <motion.div style={{ opacity: waiting }} className="absolute inset-0 flex flex-col items-center justify-center gap-2 p-3 text-center text-[12px] leading-snug text-[#4A4E55] sm:text-[13px]">
            <span className="grid h-9 w-9 place-items-center rounded-full border-2 border-dashed border-[#9AA0A8] text-[#4A4E55]">{index + 1}</span>
            Waiting for a moment
          </motion.div>
          <motion.div style={{ opacity: shown, y }} className="absolute inset-0 bg-[#EEF0F2]">
            <InViewVideo className="h-full w-full object-cover" poster={clip.poster} src={clip.video} paused={still} />
            <figcaption className="absolute inset-x-2 bottom-[16%] text-center text-[clamp(11px,1.5vw,17px)] font-extrabold leading-tight text-white [paint-order:stroke] [-webkit-text-stroke:3px_#000]">
              {clip.caption}
            </figcaption>
          </motion.div>
        </div>
      </figure>
      <div className="mt-3 text-[13px] leading-snug sm:text-sm">
        <p className="font-medium text-black">{clip.platform}</p>
        <motion.p style={{ opacity: scheduled }} className="tabular-nums text-[#6B6F76]">from {timecode(clip.start)} to {timecode(clip.end)}</motion.p>
      </div>
    </div>
  );
}
