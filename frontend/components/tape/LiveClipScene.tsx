'use client';

import { useEffect, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { Check } from 'lucide-react';
import { INK } from './art-kit';
import { BrandTile } from './brands';
import { GAME } from './game';
import { InViewVideo } from './InViewVideo';

/**
 * Clips while live, with a human yes. The stream keeps running on the left;
 * Cue marks a moment, cuts it to 9:16 and sends the draft to the host's phone
 * as a notification (iOS / Buffer approval pattern: the decision comes to the
 * person, it never blocks the stream). The phone loops through the states a
 * real approval goes through: drafted, approved, posted.
 *
 * All parts are sized in em so the same components serve the scaled desktop
 * scene (font-size from cqw) and the stacked phone layout (fixed 14px).
 */

type Step = 'drafted' | 'approved' | 'posted';
const STEPS: readonly Step[] = ['drafted', 'approved', 'posted'];
const STEP_MS = 2200;

function useApprovalLoop(): Step {
  const reduce = useReducedMotion();
  const [i, setI] = useState(0);
  useEffect(() => {
    if (reduce) return;
    const id = window.setInterval(() => setI((n) => (n + 1) % STEPS.length), STEP_MS);
    return () => window.clearInterval(id);
  }, [reduce]);
  return STEPS[i];
}

const W = 1200;
const H = 600;
const at = (x: number, y: number, w: number) => ({ left: `${(x / W) * 100}%`, top: `${(y / H) * 100}%`, width: `${(w / W) * 100}%` });

export function LiveClipScene() {
  const step = useApprovalLoop();
  return (
    <>
      <div className="hidden md:block">
        <div className="relative w-full text-[clamp(8px,1.2cqw,15px)] [container-type:inline-size]" style={{ aspectRatio: `${W} / ${H}` }} role="img" aria-label="A live game stream keeps running while Cue cuts a moment into a vertical clip and sends it to the host's phone for approval">
          <Lines />
          <div className="absolute" style={at(16, 70, 520)}><LiveCard /></div>
          <div className="absolute" style={{ ...at(604, 150, 150), transform: 'rotate(-4deg)' }}><ClipCard /></div>
          <div className="absolute" style={at(840, 10, 320)}><Phone step={step} /></div>
        </div>
      </div>
      <div className="grid gap-4 text-[14px] md:hidden">
        <LiveCard />
        <Phone step={step} />
      </div>
    </>
  );
}

function Lines() {
  const reduce = useReducedMotion();
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="absolute inset-0 h-full w-full" aria-hidden>
      {['M538 420 C 566 420, 580 400, 606 384', 'M760 280 C 790 280, 800 200, 852 190'].map((d) => (
        <motion.path
          key={d}
          d={d}
          fill="none"
          stroke={INK}
          strokeWidth={2}
          strokeLinecap="round"
          strokeDasharray="5 9"
          animate={reduce ? undefined : { strokeDashoffset: [0, -28] }}
          transition={{ duration: 1, repeat: Infinity, ease: 'linear' }}
        />
      ))}
    </svg>
  );
}

/** The stream, still live, with the moment Cue marked on its timeline. */
function LiveCard() {
  return (
    <div className="overflow-hidden rounded-[1.1em] border border-[#E3E5E8] bg-white shadow-[0_30px_60px_-30px_rgba(0,0,0,0.4)]">
      <div className="flex items-center justify-between px-[1em] py-[0.7em]">
        <span className="font-semibold">Your stream</span>
        <span className="rounded-full bg-[#FF3B1F] px-[0.8em] py-[0.15em] font-semibold text-white">LIVE 12:41</span>
      </div>
      <InViewVideo className="block aspect-video w-full object-cover" poster={GAME.poster}>
        <source src={GAME.webm} type="video/webm" />
        <source src={GAME.mp4} type="video/mp4" />
      </InViewVideo>
      <div className="px-[1em] pb-[0.9em] pt-[0.8em]">
        <div className="relative h-[0.6em] rounded-full bg-[#EEF0F2]">
          <span className="absolute inset-y-0 left-0 w-[86%] rounded-full bg-black" />
          <span className="absolute -inset-y-[0.25em] left-[66%] w-[9%] rounded-[0.3em] border-2 border-black bg-[#C7F000]" />
          <span className="absolute -top-[0.45em] left-[86%] h-[1.5em] w-[0.2em] rounded-full bg-[#FF3B1F]" />
        </div>
        <p className="mt-[0.7em] text-[#4A4E55]">Cue marked a moment at 10:52 and cut it to 9:16</p>
      </div>
    </div>
  );
}

/** The drafted vertical clip, mid-flight between the stream and the phone. */
function ClipCard() {
  return (
    <div className="relative aspect-[9/16] overflow-hidden rounded-[1em] border-[3px] border-[#C7F000] bg-black shadow-[0_24px_50px_-20px_rgba(0,0,0,0.5)]">
      <InViewVideo className="h-full w-full object-cover" src={GAME.clip} poster={GAME.vertical} />
      <span className="absolute inset-x-[8%] bottom-[8%] rounded-[0.4em] bg-black/70 px-[0.5em] py-[0.3em] text-center font-semibold leading-tight text-white">
        That jump, first try
      </span>
    </div>
  );
}

/** The host's phone: the approval request, then the confirmation. */
function Phone({ step }: { step: Step }) {
  return (
    <div className="mx-auto w-full max-w-[22em] rounded-[2.6em] border-[0.45em] border-black bg-[#F5F6F7] p-[0.9em] shadow-[0_40px_80px_-40px_rgba(0,0,0,0.5)]">
      <div className="mx-auto mb-[1em] h-[1.4em] w-[6em] rounded-full bg-black" />
      <p className="text-center text-[2.4em] font-semibold leading-none tracking-[-0.02em]">12:43</p>
      <p className="mb-[1.2em] mt-[0.3em] text-center text-[#6B6F76]">Tuesday, still live</p>
      <div className="grid gap-[0.6em]" aria-live="polite">
        <Notification step={step} />
        <AnimatePresence initial={false}>
          {step === 'posted' && (
            <motion.div key="tt" initial={{ opacity: 0, y: -8, height: 0 }} animate={{ opacity: 1, y: 0, height: 'auto' }} exit={{ opacity: 0, height: 0 }}>
              <Posted brand="tiktok" text="Posted to TikTok" sub="Just now, still live" />
            </motion.div>
          )}
        </AnimatePresence>
        <Posted brand="instagram" text="Posted to Reels" sub="9 min ago" />
      </div>
    </div>
  );
}

function Notification({ step }: { step: Step }) {
  return (
    <div className="rounded-[1.2em] bg-white p-[0.8em] shadow-[0_8px_24px_-12px_rgba(0,0,0,0.25)]">
      <p className="flex items-center gap-[0.5em] text-[0.9em] text-[#6B6F76]">
        <span className="grid h-[1.6em] w-[1.6em] place-items-center rounded-[0.4em] bg-black"><span className="h-[0.5em] w-[0.5em] rounded-full bg-[#FF3B1F]" /></span>
        Cue, now
      </p>
      <div className="mt-[0.6em] flex gap-[0.7em]">
        <span className="relative aspect-[9/16] w-[3.6em] shrink-0 overflow-hidden rounded-[0.5em] bg-black">
          <InViewVideo className="h-full w-full object-cover" src={GAME.clip} poster={GAME.vertical} />
        </span>
        <span className="min-w-0">
          <span className="block font-semibold leading-snug">New clip from your live</span>
          <span className="mt-[0.2em] block leading-snug text-[#4A4E55]">&ldquo;That jump, first try&rdquo;</span>
          <span className="mt-[0.4em] flex items-center gap-[0.4em] text-[0.9em] text-[#4A4E55]">
            <BrandTile name="tiktok" className="h-[1.4em] w-[1.4em]" /> For TikTok
          </span>
        </span>
      </div>
      <div className="mt-[0.8em] grid grid-cols-2 gap-[0.5em] font-semibold">
        {step === 'drafted' ? (
          <span className="rounded-full border-2 border-black bg-[#C7F000] py-[0.45em] text-center">Approve</span>
        ) : (
          <span className="flex items-center justify-center gap-[0.3em] rounded-full border-2 border-black bg-black py-[0.45em] text-[#C7F000]">
            <Check className="h-[1em] w-[1em]" strokeWidth={3} /> {step === 'approved' ? 'Posting' : 'Approved'}
          </span>
        )}
        <span className="rounded-full border-2 border-[#C9CDD2] py-[0.45em] text-center text-[#4A4E55]">Skip</span>
      </div>
    </div>
  );
}

function Posted({ brand, text, sub }: { brand: 'tiktok' | 'instagram'; text: string; sub: string }) {
  return (
    <div className="flex items-center gap-[0.7em] rounded-[1.2em] bg-white p-[0.7em]">
      <BrandTile name={brand} className="h-[2.2em] w-[2.2em]" />
      <span className="min-w-0 flex-1">
        <span className="block font-semibold leading-tight">{text}</span>
        <span className="block text-[0.9em] text-[#6B6F76]">{sub}</span>
      </span>
      <span className="grid h-[1.6em] w-[1.6em] place-items-center rounded-full bg-[#C7F000]"><Check className="h-[0.9em] w-[0.9em]" strokeWidth={3} /></span>
    </div>
  );
}
