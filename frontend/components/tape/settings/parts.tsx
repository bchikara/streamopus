'use client';

import type { ReactNode } from 'react';
import { FOCUS, KBD, LIST_CARD } from '../ui';

/**
 * Settings building blocks, from the shared rules in ../ui: groups are white
 * cards with a black outline (home's "Needs you"), one setting per row with
 * its name on the left and the control on the right (Linear, GitHub,
 * Discord settings), lime only for what is on.
 */

export function Group({ title, children }: { title?: string; children: ReactNode }) {
  return (
    <section className="space-y-3">
      {title && <h3 className="text-[15px] font-semibold">{title}</h3>}
      <div className={LIST_CARD}>{children}</div>
    </section>
  );
}

/** One setting. `stack` puts the control under the text (device pickers, previews). */
export function Row({ title, hint, children, stack = false }: { title: string; hint?: string; children: ReactNode; stack?: boolean }) {
  return (
    <div className={`px-5 py-4 ${stack ? 'space-y-3' : 'flex flex-wrap items-center justify-between gap-x-6 gap-y-3'}`}>
      <div className="min-w-0 max-w-[460px]">
        <p className="text-[15px] font-medium">{title}</p>
        {hint && <p className="mt-0.5 text-[14px] leading-snug text-[#4A4E55]">{hint}</p>}
      </div>
      <div className={stack ? 'min-w-0' : 'shrink-0'}>{children}</div>
    </div>
  );
}

/** An on/off switch: lime when on, like every "on" state in Cue. */
export function Switch({ label, on, onChange, disabled = false }: { label: string; on: boolean; onChange: (v: boolean) => void; disabled?: boolean }) {
  return (
    <button type="button" role="switch" aria-checked={on} aria-label={label} disabled={disabled} onClick={() => onChange(!on)}
      className={`relative h-7 w-12 shrink-0 rounded-full border-2 border-black transition-colors disabled:cursor-not-allowed disabled:opacity-70 ${on ? 'bg-[#C7F000]' : 'bg-[#E3E5E8]'} ${FOCUS}`}>
      <span className={`absolute top-1/2 h-5 w-5 -translate-y-1/2 rounded-full border-2 border-black bg-white transition-[left] ${on ? 'left-[21px]' : 'left-[1px]'}`} />
    </button>
  );
}

/** A setting that is a switch. */
export function Toggle({ label, hint, on, onChange }: { label: string; hint?: string; on: boolean; onChange: (v: boolean) => void }) {
  return <Row title={label} hint={hint}><Switch label={label} on={on} onChange={onChange} /></Row>;
}

/** A key, styled like the hints on the home screen. */
export function Kbd({ children }: { children: ReactNode }) {
  return <kbd className={KBD}>{children}</kbd>;
}
