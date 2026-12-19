'use client';

import Link from 'next/link';
import { Check, Scissors } from 'lucide-react';
import { BTN_PRIMARY_SM, FOCUS } from '../ui';
import { CLIP_STEPS, clipStep, clipsLine, type Recap } from '@/lib/recap/recapView';

/**
 * "Your clips are coming": the async job shown the way Vercel and GitHub
 * Actions show a pipeline, as named steps with the current one marked, and
 * Descript's "transcribing" percent when there is one. It resolves to a link
 * to the clips; it never fills toward failure.
 */
export function RecapClips({ recap }: { recap: Recap }) {
  const c = recap.clips;
  const step = clipStep(c.state);
  const ready = c.state === 'ready';
  const href = `/dashboard/library/${recap.session.id}?tab=moments`;
  return (
    <section aria-labelledby="recap-clips" className="rounded-[20px] bg-[#F6F7F8] p-4 sm:p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 id="recap-clips" className="flex items-center gap-2 font-tape-display text-[22px] font-medium leading-tight"><Scissors size={18} aria-hidden /> {ready ? 'Your clips are ready' : 'Your clips are coming'}</h2>
          <p data-testid="recap-clips-line" aria-live="polite" className="mt-0.5 text-[15px] text-[#4A4E55]">{clipsLine(c)}</p>
        </div>
        {ready && <Link data-testid="recap-clips-link" href={href} className={BTN_PRIMARY_SM}>See {c.count} {c.count === 1 ? 'clip' : 'clips'}</Link>}
      </div>
      <ol className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4" aria-label="Steps to clips">
        {CLIP_STEPS.map((label, i) => {
          const done = i < step || (ready && i === step);
          const now = i === step && !ready;
          return (
            <li key={label} aria-current={now ? 'step' : undefined}
              className={`flex items-center gap-2 rounded-full border-[1.5px] px-3 py-1.5 text-[13px] font-medium ${done ? 'border-black bg-white' : now ? 'border-black bg-white' : 'border-[#C9CDD2] text-[#6B6F76]'}`}>
              <span aria-hidden className={`grid h-4 w-4 shrink-0 place-items-center rounded-full ${done ? 'bg-[#C7F000] ring-1 ring-black' : now ? 'animate-pulse bg-black' : 'bg-[#E3E5E8]'}`}>
                {done && <Check size={10} strokeWidth={3} />}
              </span>
              {label}
            </li>
          );
        })}
      </ol>
      {!ready && (
        <p className="mt-3 text-[14px] text-[#4A4E55]">
          You can leave this page; we keep going. <Link href={href} className={`rounded underline underline-offset-2 hover:text-black ${FOCUS}`}>Open the session</Link>
        </p>
      )}
    </section>
  );
}
