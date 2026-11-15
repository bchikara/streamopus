'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { Check } from 'lucide-react';
import { listSetups } from '../setups/api';
import { BTN_PRIMARY_SM, BTN_SECONDARY, FOCUS } from '../ui';

/**
 * Home before the first recording: a welcome and three steps that tick
 * themselves off (Loom's and Notion's getting-started lists), each with one
 * action, the next one highlighted. Only things that work today, nothing
 * about features still being built. The earlier versions were either too
 * much (illustration, sample banner, clip promises) or a single line in an
 * empty box (owner, 2026-11-12 and 2026-11-15).
 */

interface Step { id: string; title: string; body: string; done: boolean; action: React.ReactNode }

export function FirstRun({ name, onRecord, hasTakes, hasBooking }: { name?: string; onRecord: () => void; hasTakes: boolean; hasBooking: boolean }) {
  const [hasSetup, setHasSetup] = useState(false);
  useEffect(() => { void listSetups().then((l) => setHasSetup(Boolean(l?.length))); }, []);

  const steps: Step[] = [
    { id: 'test', title: 'Check your camera and mic', body: 'Record a 30 second test, then play it back from your Library.', done: hasTakes, action: 'record' },
    { id: 'guest', title: 'Invite a guest', body: 'Book a time. Your guest gets an email with the link and a calendar invite, and reminders before.', done: hasBooking, action: '/dashboard/schedule?book=1' },
    { id: 'live', title: 'Get ready to go live', body: 'Make a setup: your scenes, your look and where you stream, saved for every show.', done: hasSetup, action: '/dashboard/setups' },
  ].map((s) => ({ ...s, action: s.action })) as Step[];
  const next = steps.find((s) => !s.done)?.id;
  const doneCount = steps.filter((s) => s.done).length;
  const label: Record<string, string> = { test: 'Record a test', guest: 'Book a session', live: 'Make a setup' };

  return (
    <section aria-labelledby="welcome-title" className="self-start rounded-[24px] bg-[#F6F7F8] p-6 sm:p-8">
      <p className="text-[14px] font-medium text-[#4A4E55]">{doneCount} of 3 done</p>
      <h2 id="welcome-title" className="mt-1 font-tape-display text-[30px] font-medium leading-tight">Welcome to Cue{name ? `, ${name.split(' ')[0]}` : ''}</h2>
      <p className="mt-1 text-[16px] text-[#4A4E55]">Three steps to your first show. Each one ticks itself off when you have done it.</p>
      <ol className="mt-6 divide-y divide-[#E3E5E8] rounded-[20px] border-[1.5px] border-black bg-white">
        {steps.map((s, i) => {
          const cls = s.id === next ? BTN_PRIMARY_SM : BTN_SECONDARY;
          const act = s.action === 'record'
            ? <button type="button" onClick={onRecord} className={cls}>{label[s.id]}</button>
            : <Link href={String(s.action)} className={cls}>{label[s.id]}</Link>;
          return (
            <li key={s.id} className="flex flex-wrap items-center gap-4 px-5 py-4">
              <span className={`grid h-9 w-9 shrink-0 place-items-center rounded-full border-2 border-black text-[15px] font-semibold ${s.done ? 'bg-[#C7F000]' : 'bg-white'}`} aria-hidden="true">
                {s.done ? <Check size={17} strokeWidth={3} /> : i + 1}
              </span>
              <div className="min-w-[200px] flex-1">
                <p className={`text-[16px] font-semibold ${s.done ? 'text-[#4A4E55] line-through decoration-2' : ''}`}>{s.title}<span className="sr-only">{s.done ? ' (done)' : ''}</span></p>
                <p className="mt-0.5 text-[14px] leading-snug text-[#4A4E55]">{s.body}</p>
              </div>
              {!s.done && act}
            </li>
          );
        })}
      </ol>
      <p className="mt-4 text-[14px] text-[#4A4E55]">Questions? <Link href="/contact" className={`rounded font-medium text-black underline underline-offset-4 ${FOCUS}`}>Talk to us</Link>.</p>
    </section>
  );
}
