'use client';

import { useState } from 'react';
import Link from 'next/link';
import { CalendarPlus, Sparkles } from 'lucide-react';
import { ClipperArt } from '../illustrations';
import { SampleShow } from './SampleShow';

/**
 * First run (Loom / Canva pattern): instead of an empty sheet, the three steps
 * that make Cue click, in order. Activation is a guest joined and a first take
 * saved, so that is what the steps lead to.
 */

const FOCUS = 'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-black';

const STEPS = [
  { n: 1, title: 'Record a 30 second test', body: 'Check your camera and mic, and see your first take land safely.', href: '/dashboard/projects/new', cta: 'Record a test', primary: true },
  { n: 2, title: 'Invite your first guest', body: 'Book a time and send one link. They join from the browser, no download.', href: '/dashboard/schedule', cta: 'Book a session', icon: CalendarPlus },
  { n: 3, title: 'Keep the moments Cue finds', body: 'After a take, Cue picks the parts worth posting. You keep or skip each one.', href: '/dashboard/grow', cta: 'See how', icon: Sparkles },
] as const;

export function FirstRun({ onRecord }: { onRecord: () => void }) {
  const [sample, setSample] = useState(false);
  return (
    <section aria-label="Get started" className="rounded-[28px] bg-[#F6F7F8] p-6 sm:p-8">
      <div className="grid items-center gap-6 sm:grid-cols-[minmax(0,1fr)_200px]">
        <div>
          <h2 className="font-tape-display text-[30px] font-medium leading-tight tracking-[-0.02em]">Your studio is ready for its first take.</h2>
          <p className="mt-2 text-[16px] text-[#4A4E55]">Three steps and you will have a recording, a guest and your first clips.</p>
        </div>
        <div className="hidden sm:block"><ClipperArt /></div>
      </div>
      <button type="button" onClick={() => setSample(true)} className={`mt-6 flex w-full items-center justify-between gap-4 rounded-[18px] border-2 border-black bg-[#C7F000] p-4 text-left shadow-[0_4px_0_0_#000] transition-[transform,box-shadow] active:translate-y-[3px] active:shadow-[0_1px_0_0_#000] ${FOCUS}`}>
        <span>
          <span className="block text-[17px] font-semibold">Try it on a sample episode first</span>
          <span className="block text-[14px]">See a finished take, its safe tracks and three moments to keep. Takes a minute.</span>
        </span>
        <span className="shrink-0 rounded-full bg-black px-4 py-2 text-[14px] font-medium text-white">Open sample</span>
      </button>
      <ol className="mt-6 space-y-3">
        {STEPS.map((s) => (
          <li key={s.n} className="flex flex-wrap items-center gap-4 rounded-[18px] bg-white p-4">
            <span className={`grid h-9 w-9 shrink-0 place-items-center rounded-full text-[15px] font-semibold ${s.n === 1 ? 'border-2 border-black bg-[#C7F000]' : 'border-[1.5px] border-[#C9CDD2]'}`}>{s.n}</span>
            <span className="min-w-0 flex-1">
              <span className="block text-[17px] font-medium">{s.title}</span>
              <span className="block text-[14px] text-[#4A4E55]">{s.body}</span>
            </span>
            {'primary' in s ? (
              <button type="button" onClick={onRecord} className={`rounded-full bg-[#FF3B1F] px-4 py-2 text-[14px] font-medium text-white ${FOCUS}`}>{s.cta}</button>
            ) : (
              <Link href={s.href} className={`rounded-full border-[1.5px] border-black px-4 py-2 text-[14px] font-medium hover:bg-black hover:text-white ${FOCUS}`}>{s.cta}</Link>
            )}
          </li>
        ))}
      </ol>
      <SampleShow open={sample} onClose={() => setSample(false)} />
    </section>
  );
}
