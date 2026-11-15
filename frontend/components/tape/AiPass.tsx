'use client';

import { useEffect, useState } from 'react';
import Image from 'next/image';
import { AnimatePresence, motion } from 'framer-motion';
import { Check, Play, RotateCcw } from 'lucide-react';
import { DraftArt, EraseArt, MarkArt, TightenArt } from './ai-art';
import { CLIPS } from './episode';

/**
 * "Run Cue on this transcript": the AI doing visible work on real text,
 * one pass at a time, with a step log beside it (Vercel / GitHub Actions
 * pattern: each step announces itself, then shows what it changed). The
 * visitor starts it, so the motion answers an action instead of decorating.
 */

type Kind = 'w' | 'filler' | 'pause';
interface Token { t: string; kind: Kind; moment?: boolean }
interface Line { speaker: 'Sam' | 'Maya'; tokens: Token[] }

const w = (s: string, moment = false): Token[] => s.split(' ').map((t) => ({ t, kind: 'w', moment }));
const f = (t: string, moment = false): Token => ({ t, kind: 'filler', moment });
const p = (t: string, moment = false): Token => ({ t, kind: 'pause', moment });

const TRANSCRIPT: Line[] = [
  { speaker: 'Sam', tokens: [...w('So,'), f('um,'), ...w('when did you actually quit the day job?')] },
  { speaker: 'Maya', tokens: [...w('Honestly?'), f('Um,'), ...w('it was'), f('like', true), ...w('the week my first clip did a million views.', true), p('2.4s', true), f('You know,', true), ...w('one clip.', true)] },
  { speaker: 'Sam', tokens: [...w('From a,', true), f('uh,', true), ...w('two hour episode.', true)] },
  { speaker: 'Maya', tokens: [...w('Forty seconds. I almost,', true), f('like,', true), ...w('cut that part.', true), p('3.1s'), ...w('The good bit is always buried.')] },
];

const STEPS = [
  { title: 'Removing filler words', done: 'Removed 6 filler words' },
  { title: 'Tightening long pauses', done: 'Shortened 2 pauses to 0.4s' },
  { title: 'Finding the moment', done: 'Found 1 moment, 0:05 to 0:14' },
  { title: 'Drafting the post', done: 'Drafted a title and caption' },
] as const;

const STEP_MS = 1300;

function useAiPass() {
  const [step, setStep] = useState(-1); // -1 idle, 0..3 running step, 4 finished
  useEffect(() => {
    if (step < 0 || step >= STEPS.length) return;
    const id = window.setTimeout(() => setStep((s) => s + 1), STEP_MS);
    return () => window.clearTimeout(id);
  }, [step]);
  return { step, run: () => setStep(0), reset: () => setStep(-1) };
}

const STEP_ART = [EraseArt, TightenArt, MarkArt, DraftArt] as const;

export function AiPass() {
  const { step, run, reset } = useAiPass();
  const finished = step >= STEPS.length;
  return (
    <div className="grid items-start gap-10 lg:grid-cols-[minmax(0,7fr)_minmax(0,5fr)] lg:gap-14">
      <div>
        <TranscriptSheet step={step} />
        <PostDraft ready={finished} />
      </div>
      <div className="rounded-[14px] border-2 border-black bg-white p-5 sm:p-6 lg:sticky lg:top-24">
        <div className="flex items-center justify-between gap-4">
          <p className="text-[17px] font-semibold">{finished ? 'Done in a few seconds' : step >= 0 ? 'Cue is working on it' : 'Four passes, one click'}</p>
          {step >= 0 && !finished && <span className="h-2.5 w-2.5 animate-pulse rounded-full bg-[#C7F000] ring-2 ring-black" aria-hidden />}
        </div>
        <ol className="mt-5 space-y-3" aria-live="polite">
          {STEPS.map((st, i) => <StepRow key={st.title} index={i} step={step} title={st.title} done={st.done} />)}
        </ol>
        <div className="mt-6">
          {step < 0 && (
            <button type="button" onClick={run} className="flex w-full items-center justify-center gap-2 rounded-full border-2 border-black bg-[#C7F000] shadow-[0_4px_0_0_#000] active:translate-y-[2px] active:shadow-[0_2px_0_0_#000] px-6 py-3 text-[15px] font-semibold text-black focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-black">
              <Play size={14} className="fill-current" /> Run Cue on this transcript
            </button>
          )}
          {finished && (
            <button type="button" onClick={reset} className="flex w-full items-center justify-center gap-2 rounded-full border-[1.6px] border-black px-5 py-3 text-[15px] font-medium focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-black">
              <RotateCcw size={14} /> Put the raw transcript back
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

function TranscriptSheet({ step }: { step: number }) {
  return (
    <div className="overflow-hidden rounded-[14px] border-2 border-black bg-white">
      <div className="flex items-center gap-2 border-b-2 border-black px-4 py-2.5 text-[13px]">
        <span className="h-2.5 w-2.5 rounded-full bg-[#FF3B1F]" />
        <span className="h-2.5 w-2.5 rounded-full bg-[#EEF0F2] ring-1 ring-black/20" />
        <span className="ml-2 font-medium">Episode 41, transcript</span>
      </div>
      <div className="space-y-4 p-5 text-[17px] leading-[1.75] sm:p-7">
        {TRANSCRIPT.map((line, i) => <TranscriptLine key={i} line={line} step={step} />)}
      </div>
    </div>
  );
}

function TranscriptLine({ line, step }: { line: Line; step: number }) {
  return (
    <p>
      <span className="mr-2 font-semibold">{line.speaker}</span>
      {line.tokens.map((tok, i) => <Word key={i} tok={tok} step={step} />)}
    </p>
  );
}

function Word({ tok, step }: { tok: Token; step: number }) {
  const lit = tok.moment && step >= 2;
  const hl = lit ? 'bg-[#C7F000]' : 'bg-transparent';
  if (tok.kind === 'filler') {
    const gone = step >= 0;
    return (
      <motion.span
        animate={{ opacity: gone ? 0.35 : 1 }}
        className={`${hl} transition-colors duration-500 ${gone ? 'text-[#C42A14] line-through decoration-2' : ''}`}
      >
        {tok.t}{' '}
      </motion.span>
    );
  }
  if (tok.kind === 'pause') {
    const short = step >= 1;
    return (
      <span className={`${hl} transition-colors duration-500`}>
        <span className="mx-0.5 inline-block rounded-[4px] border border-dashed border-[#9AA0A8] px-1.5 align-[2px] text-[12px] leading-5 text-[#6B6F76] tabular-nums">
          {short ? `${tok.t} to 0.4s` : `${tok.t} pause`}
        </span>{' '}
      </span>
    );
  }
  return <span className={`${hl} transition-colors duration-500`}>{tok.t} </span>;
}

/**
 * Each pass is a row with its own drawing. Waiting: drawn in grey so the
 * panel is never blank. Running: redrawn in full ink (one remount replays
 * the line animation, and done keeps it). Done: the result replaces the label, with a lime check.
 */
function StepRow({ index, step, title, done }: { index: number; step: number; title: string; done: string }) {
  const state = step > index ? 'done' : step === index ? 'running' : 'waiting';
  const StepArt = STEP_ART[index];
  return (
    <li className={`flex items-center gap-4 rounded-[12px] p-2 transition-colors duration-300 ${state === 'running' ? 'bg-[#F4F8DC]' : ''}`}>
      <div className={`relative w-[120px] shrink-0 rounded-[10px] border-2 bg-white p-1.5 transition-[filter,opacity,border-color] duration-500 sm:w-[140px] ${state === 'waiting' ? 'border-[#E3E5E8] opacity-45 grayscale' : 'border-black'}`}>
        <StepArt key={state === 'waiting' ? 'waiting' : 'active'} state="show" />
        {state === 'done' && (
          <span className="absolute -right-2 -top-2 grid h-6 w-6 place-items-center rounded-full border-2 border-black bg-[#C7F000]"><Check size={12} strokeWidth={3} /></span>
        )}
      </div>
      <div className="min-w-0">
        <p className={`text-[15px] font-medium leading-snug sm:text-[16px] ${state === 'waiting' ? 'text-[#6B6F76]' : 'text-black'}`}>{state === 'done' ? done : title}</p>
        {index === 2 && state === 'done' && (
          <p className="mt-0.5 text-[13px] leading-snug text-[#4A4E55]">A real number, a reversal, and it stands on its own.</p>
        )}
      </div>
    </li>
  );
}

/** The draft lands under the transcript it came from, waiting for approval. */
function PostDraft({ ready }: { ready: boolean }) {
  return (
    <div className={`mt-5 rounded-[14px] border-2 p-5 transition-colors duration-500 ${ready ? 'border-black bg-white' : 'border-dashed border-[#C9CDD2]'}`}>
      <AnimatePresence mode="wait">
        {ready ? (
          <motion.div key="post" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={{ duration: 0.4, ease: [0.16, 1, 0.3, 1] }} className="flex gap-4">
            <Image src={CLIPS[0].poster} alt="" width={405} height={720} className="h-[104px] w-[58px] shrink-0 rounded-[8px] border-2 border-black object-cover" />
            <div className="min-w-0">
              <p className="text-[13px] text-[#6B6F76]">Draft for TikTok, waiting for your OK</p>
              <p className="mt-0.5 text-[17px] font-semibold leading-snug">One 40-second clip changed everything</p>
              <p className="mt-1 text-[14px] leading-snug text-[#4A4E55]">Maya almost cut the part that got a million views. Full episode on the channel.</p>
              <div className="mt-2.5 flex gap-2 text-[13px]" aria-hidden>
                <span className="rounded-full bg-black px-3 py-1 text-white">Approve</span>
                <span className="rounded-full border border-black/25 px-3 py-1">Rewrite</span>
              </div>
            </div>
          </motion.div>
        ) : (
          <motion.p key="empty" exit={{ opacity: 0 }} className="text-[15px] text-[#6B6F76]">The post draft lands here, with the clip it belongs to.</motion.p>
        )}
      </AnimatePresence>
    </div>
  );
}
