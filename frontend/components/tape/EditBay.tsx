'use client';

import { useEffect, useRef, useState } from 'react';
import { preload } from 'react-dom';
import { useMotionValue, useReducedMotion } from 'framer-motion';
import Image from 'next/image';
import { Pause, Play } from 'lucide-react';
import { Tape } from './Tape';
import { CLIPS, EPISODE_DURATION, EPISODE_SRC, cueAt, timecode, type Clip, type Cue } from './episode';

/**
 * Hero: one editor surface, the way Descript and Opus Clip present it. The
 * episode, the moments Cue found in it, and the tape they sit on are a single
 * card, so the page explains "this is your recording, and this is what Cue
 * pulled out of it" in one picture. No drawn hardware: real footage beside a
 * drawn device always reads as clip-art. The
 * playhead follows the real playback and clicking the tape seeks it — the
 * pattern every editor (Premiere, Descript, Riverside's editor) uses, so the
 * page explains "this is your recording" without a sentence of copy.
 * The caption under the monitor is the live transcript line.
 *
 * Autoplay is muted and pausable; with reduced motion it starts paused.
 * Speed: the poster frame is preloaded at high priority and is what paints
 * first (the page's largest paint); playback starts after the page's load
 * event, so the 1.6 MB episode never competes with the page itself.
 */

/** Runs `fn` once the page has finished loading (now, if it already has). */
function afterLoad(fn: () => void): () => void {
  if (document.readyState === 'complete') { const id = window.setTimeout(fn, 0); return () => window.clearTimeout(id); }
  window.addEventListener('load', fn, { once: true });
  return () => window.removeEventListener('load', fn);
}

function useEpisodePlayback() {
  const video = useRef<HTMLVideoElement>(null);
  const time = useMotionValue(0);
  const reduce = useReducedMotion();
  const [playing, setPlaying] = useState(false);
  const [cue, setCue] = useState<Cue | null>(null);
  const [clock, setClock] = useState(0);

  useEffect(() => {
    const el = video.current;
    if (!el) return;
    const stopWaiting = reduce ? () => undefined : afterLoad(() => { el.play().catch(() => setPlaying(false)); });
    let frame = 0;
    const tick = () => {
      const t = el.currentTime;
      time.set(t);
      setCue((prev) => {
        const next = cueAt(t);
        return prev === next ? prev : next;
      });
      setClock((prev) => (Math.floor(prev) === Math.floor(t) ? prev : t));
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => { cancelAnimationFrame(frame); stopWaiting(); };
  }, [reduce, time]);

  const toggle = () => {
    const el = video.current;
    if (!el) return;
    if (el.paused) el.play().catch(() => setPlaying(false));
    else el.pause();
  };
  const seek = (seconds: number) => {
    const el = video.current;
    if (!el) return;
    el.currentTime = Math.min(EPISODE_DURATION - 0.05, Math.max(0, seconds));
    time.set(el.currentTime);
  };

  return { video, time, playing, setPlaying, cue, clock, toggle, seek };
}

/** `intro` is the hero copy; the editor card sits under it at full width. */
export function EditBay({ intro }: { intro: React.ReactNode }) {
  preload(EPISODE_SRC.poster, { as: 'image', fetchPriority: 'high' });
  const { video, time, playing, setPlaying, cue, clock, toggle, seek } = useEpisodePlayback();
  const found = useMotionValue(1);
  const regions = CLIPS.map((c) => ({ start: c.start, end: c.end, selected: found }));
  const active = CLIPS.findIndex((c) => clock >= Math.floor(c.start) && clock < c.end);

  return (
    <div className="mx-auto max-w-[1280px] px-5 sm:px-8">
      {intro}
      <div className="mt-12 rounded-[26px] border-2 border-black bg-white p-3 shadow-[0_4px_0_0_#000] sm:mt-16 sm:p-4">
        <div className="grid gap-3 sm:gap-4 lg:grid-cols-[minmax(0,1fr)_330px]">
          <div className="relative aspect-video overflow-hidden rounded-[18px] bg-black">
            <video
              ref={video}
              className="block h-full w-full object-cover"
              poster={EPISODE_SRC.poster}
              muted
              loop
              playsInline
              preload="none"
              onPlay={() => setPlaying(true)}
              onPause={() => setPlaying(false)}
            >
              <source src={EPISODE_SRC.webm} type="video/webm" />
              <source src={EPISODE_SRC.mp4} type="video/mp4" />
            </video>
            <span className="absolute left-4 top-4 flex items-center gap-2 rounded-full bg-black/55 px-3 py-1.5 text-[13px] font-medium text-white backdrop-blur">
              <span className="h-2 w-2 rounded-full bg-[#FF3B1F]" /> <span className="hidden sm:inline">Recorded on each guest&apos;s device</span><span className="sm:hidden">Recorded locally</span>
            </span>
            <button
              type="button"
              onClick={toggle}
              aria-label={playing ? 'Pause the episode' : 'Play the episode'}
              className="absolute right-4 top-4 grid h-10 w-10 place-items-center rounded-full bg-white/90 text-black backdrop-blur transition-transform hover:scale-105 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
            >
              {playing ? <Pause size={16} strokeWidth={2.4} /> : <Play size={16} strokeWidth={2.4} className="translate-x-px" />}
            </button>
            <Transcript cue={cue} clock={clock} />
          </div>
          <MomentsPanel active={active} onPick={(c) => seek(c.start)} />
        </div>
        <div className="mt-4 overflow-x-auto px-1 pb-1 [scrollbar-width:none]">
          <div className="relative min-w-[720px]">
            <Tape time={time} regions={regions} onSeek={seek} label="Episode timeline with three moments Cue found; click to jump" />
            <MomentNumbers active={active} />
          </div>
        </div>
      </div>
    </div>
  );
}

/**
 * What Cue pulled out, as a list beside the player (Opus Clip / Descript
 * pattern). The row for the moment playing now lights up, and its number
 * matches the badge on the tape. Clicking a row jumps the player there.
 */
function MomentsPanel({ active, onPick }: { active: number; onPick: (c: Clip) => void }) {
  return (
    <div className="flex flex-col rounded-[18px] bg-[#F5F6F7] p-3">
      <div className="px-1 pb-3 pt-1">
        <p className="text-[16px] font-semibold">Cue found 3 moments</p>
        <p className="text-[13px] text-[#6B6F76]">Cut to 9:16, captioned, ready to schedule</p>
      </div>
      <ol className="grid flex-1 gap-2">
        {CLIPS.map((c, i) => {
          const on = i === active;
          return (
            <li key={c.start}>
              <button
                type="button"
                onClick={() => onPick(c)}
                className={`flex h-full w-full items-center gap-3 rounded-[14px] border-2 p-2 text-left transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-black ${on ? 'border-black bg-[#C7F000]' : 'border-transparent bg-white hover:border-[#C9CDD2]'}`}
              >
                <span className="relative h-[84px] w-[48px] shrink-0 overflow-hidden rounded-[8px] bg-black">
                  <Image src={c.poster} alt="" fill sizes="48px" className="object-cover" />
                </span>
                <span className="min-w-0">
                  <span className="flex items-center gap-2 text-[12px] tabular-nums text-[#4A4E55]">
                    <span className={`grid h-[18px] w-[18px] place-items-center rounded-full text-[11px] font-bold ${on ? 'bg-black text-[#C7F000]' : 'bg-[#C7F000] text-black'}`}>{i + 1}</span>
                    {timecode(c.start)} to {timecode(c.end)}
                  </span>
                  <span className="mt-1 block text-[14px] font-medium leading-snug">&ldquo;{c.caption}&rdquo;</span>
                  <span className="mt-1 block text-[12px] text-[#4A4E55]">{c.platform}</span>
                </span>
              </button>
            </li>
          );
        })}
      </ol>
    </div>
  );
}

/** Numbered badges on the tape regions, matching the list rows. */
function MomentNumbers({ active }: { active: number }) {
  return (
    <div aria-hidden className="pointer-events-none absolute inset-x-0 top-[38px]">
      {CLIPS.map((c, i) => (
        <span
          key={c.start}
          className={`absolute grid h-5 w-5 place-items-center rounded-full border-2 border-black text-[11px] font-bold ${i === active ? 'bg-black text-[#C7F000]' : 'bg-[#C7F000] text-black'}`}
          style={{ left: `calc(${(c.start / EPISODE_DURATION) * 100}% + 7px)` }}
        >
          {i + 1}
        </span>
      ))}
    </div>
  );
}

/** Live captions over the picture: the transcript is being written as they talk. */
function Transcript({ cue, clock }: { cue: Cue | null; clock: number }) {
  return (
    <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/80 to-transparent px-5 pb-4 pt-12 text-white sm:px-6 sm:pb-5" aria-live="off">
      <p className="text-[12px] tabular-nums text-white/70">{timecode(clock)} of {timecode(EPISODE_DURATION)}</p>
      <p className="mt-0.5 min-h-[2.6em] text-[15px] leading-snug sm:text-[17px]">
        <span className="font-semibold">{cue ? cue.speaker : 'Room tone'}</span>{' '}
        {cue ? cue.text : 'Maya and Sam settle in before the first question.'}
      </p>
    </div>
  );
}
