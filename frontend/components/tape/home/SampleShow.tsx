'use client';

import { useEffect, useRef, useState } from 'react';
import { motion } from 'framer-motion';
import { Check, X } from 'lucide-react';
import { CLIPS, EPISODE_SRC, timecode } from '../episode';

/**
 * First-run sample (seeded-example onboarding): a finished episode with its
 * tracks safe and three moments waiting, so a new creator learns the whole
 * loop (record → safe → moments → keep) before recording anything. Local
 * only: nothing here is saved, and it says so.
 */

type Choice = 'keep' | 'skip' | null;
const FOCUS = 'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-black';

export function SampleShow({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [choices, setChoices] = useState<Choice[]>(CLIPS.map(() => null));
  const panel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    setTimeout(() => panel.current?.focus(), 30);
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', esc);
    return () => window.removeEventListener('keydown', esc);
  }, [open, onClose]);
  if (!open) return null;
  const done = choices.every(Boolean);
  const kept = choices.filter((c) => c === 'keep').length;
  const set = (i: number, c: Choice) => setChoices((x) => x.map((v, k) => (k === i ? c : v)));

  return (
    <div className="fixed inset-0 z-[70] bg-black/25" onClick={onClose}>
      <motion.div
        ref={panel} tabIndex={-1} role="dialog" aria-modal="true" aria-label="Sample episode" onClick={(e) => e.stopPropagation()}
        initial={{ x: 40, opacity: 0 }} animate={{ x: 0, opacity: 1 }} transition={{ type: 'spring', stiffness: 380, damping: 34 }}
        className="absolute inset-y-0 right-0 flex w-full max-w-[560px] flex-col overflow-y-auto bg-white outline-none"
      >
        <header className="flex items-start justify-between gap-4 border-b border-[#E3E5E8] p-5">
          <div>
            <p className="inline-block rounded-full bg-[#F1F2F4] px-2.5 py-0.5 text-[12px] font-medium text-[#4A4E55]">Sample, nothing is saved</p>
            <h2 className="mt-2 font-tape-display text-[26px] font-medium leading-tight">The Long Way Round, episode 12</h2>
            <p className="mt-1 text-[14px] text-[#4A4E55]">Recorded by Maya and Sam. This is what you get after every take.</p>
          </div>
          <button type="button" onClick={onClose} aria-label="Close sample" className={`grid h-9 w-9 place-items-center rounded-full hover:bg-[#F1F2F4] ${FOCUS}`}><X size={18} /></button>
        </header>
        <div className="space-y-5 p-5">
          <video className="aspect-video w-full rounded-[16px] bg-black object-cover" poster={EPISODE_SRC.poster} controls muted playsInline preload="metadata">
            <source src={EPISODE_SRC.webm} type="video/webm" />
            <source src={EPISODE_SRC.mp4} type="video/mp4" />
          </video>
          <ol className="space-y-2 text-[15px]">
            <li className="flex items-center gap-2"><Step n={1} /> <span><b>Recorded</b> on each person&apos;s own device, in full quality.</span></li>
            <li className="flex items-center gap-2"><Step n={2} /> <span className="flex items-center gap-1.5"><b>Safe:</b> both tracks uploaded <Check size={15} strokeWidth={3} /></span></li>
            <li className="flex items-center gap-2"><Step n={3} /> <span><b>Moments found:</b> keep the ones worth posting.</span></li>
          </ol>
          <ul className="space-y-3">
            {CLIPS.map((c, i) => (
              <li key={c.start} className={`flex gap-3 rounded-[16px] border-2 p-3 ${choices[i] === 'keep' ? 'border-black bg-[#C7F000]' : choices[i] === 'skip' ? 'border-transparent bg-[#F6F7F8] opacity-60' : 'border-[#E3E5E8]'}`}>
                <video className="aspect-[9/16] w-[72px] shrink-0 rounded-[10px] bg-black object-cover" src={c.video} poster={c.poster} muted loop playsInline autoPlay preload="metadata" />
                <div className="min-w-0 flex-1">
                  <p className="text-[13px] tabular-nums text-[#4A4E55]">{timecode(c.start)} to {timecode(c.end)} · for {c.platform}</p>
                  <p className="mt-1 text-[16px] font-medium leading-snug">&ldquo;{c.caption}&rdquo;</p>
                  {choices[i] ? (
                    <p className="mt-2 flex items-center gap-2 text-[14px] font-semibold">
                      {choices[i] === 'keep' ? <><Check size={15} /> Kept. In your account this becomes a captioned clip.</> : 'Skipped.'}
                      <button type="button" onClick={() => set(i, null)} className={`rounded font-medium underline underline-offset-4 ${FOCUS}`}>Undo</button>
                    </p>
                  ) : (
                    <div className="mt-2 flex gap-2">
                      <button type="button" onClick={() => set(i, 'skip')} className={`flex items-center gap-1.5 rounded-full border-[1.5px] border-[#C9CDD2] px-3 py-1.5 text-[14px] font-medium hover:border-black ${FOCUS}`}><X size={14} /> Skip</button>
                      <button type="button" onClick={() => set(i, 'keep')} className={`flex items-center gap-1.5 rounded-full border-2 border-black bg-[#C7F000] px-3 py-1.5 text-[14px] font-semibold ${FOCUS}`}><Check size={14} /> Keep</button>
                    </div>
                  )}
                </div>
              </li>
            ))}
          </ul>
          {done && (
            <div className="rounded-[18px] border-2 border-black bg-[#F6F7F8] p-4" role="status">
              <p className="text-[17px] font-semibold">That&apos;s the whole loop. You kept {kept} of {CLIPS.length}.</p>
              <p className="mt-1 text-[14px] text-[#4A4E55]">Now try it with your own voice: a 30 second test take is enough.</p>
              <button type="button" onClick={onClose} className={`mt-3 rounded-full bg-black px-4 py-2 text-[14px] font-medium text-white ${FOCUS}`}>Back to your studio</button>
            </div>
          )}
        </div>
      </motion.div>
    </div>
  );
}

function Step({ n }: { n: number }) {
  return <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full border-2 border-black bg-[#C7F000] text-[12px] font-bold">{n}</span>;
}
