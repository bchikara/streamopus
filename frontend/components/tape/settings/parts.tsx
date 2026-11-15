'use client';

import type { ReactNode } from 'react';
import { FOCUS } from '../ui';

/** One setting: a title (and why it matters) on the left, the control on the right. */
export function Row({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
  return (
    <div className="grid gap-3 sm:grid-cols-[200px_minmax(0,1fr)] sm:gap-6">
      <div><p className="text-[15px] font-semibold">{title}</p>{hint && <p className="mt-1 text-[13px] leading-snug text-[#4A4E55]">{hint}</p>}</div>
      <div className="min-w-0">{children}</div>
    </div>
  );
}

/** An on/off switch with its label (Discord and Zoom style). */
export function Toggle({ label, hint, on, onChange }: { label: string; hint?: string; on: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="flex cursor-pointer items-start justify-between gap-4 border-b border-[#E3E5E8] py-3 last:border-0">
      <span><span className="block text-[15px] font-medium">{label}</span>{hint && <span className="mt-0.5 block text-[13px] text-[#4A4E55]">{hint}</span>}</span>
      <button type="button" role="switch" aria-checked={on} aria-label={label} onClick={() => onChange(!on)}
        className={`relative mt-0.5 h-7 w-12 shrink-0 rounded-full border-2 border-black transition-colors ${on ? 'bg-[#C7F000]' : 'bg-white'} ${FOCUS}`}>
        <span className={`absolute top-1/2 h-5 w-5 -translate-y-1/2 rounded-full border-2 border-black bg-white transition-[left] ${on ? 'left-[22px]' : 'left-[2px]'}`} />
      </button>
    </label>
  );
}

export function Panel({ id, title, intro, children }: { id: string; title: string; intro?: string; children: ReactNode }) {
  return (
    <section id={id} aria-labelledby={`${id}-h`} className="scroll-mt-24 rounded-[24px] bg-[#F6F7F8] p-5 sm:p-7">
      <h2 id={`${id}-h`} className="font-tape-display text-[26px] font-medium leading-tight">{title}</h2>
      {intro && <p className="mt-1 text-[15px] text-[#4A4E55]">{intro}</p>}
      <div className="mt-6 space-y-6">{children}</div>
    </section>
  );
}
