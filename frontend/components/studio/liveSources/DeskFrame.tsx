'use client';

import type { ReactNode } from 'react';
import { X } from 'lucide-react';
import { ICON_BTN_SM } from '@/components/tape/ui';
import { stateText, type SendState } from './useLiveSource';

/**
 * The docked card a live source is driven from: a name, one calm status line
 * (green dot when live, red text only when a change was refused or lost) and
 * a close button. Non-modal (Figma's floating property panel): the program
 * stays visible and clickable beside it. Escape closes it.
 */

export function DeskFrame({ title, state, onClose, testId, children }: { title: string; state: SendState; onClose: () => void; testId: string; children: ReactNode }) {
  return (
    <section
      role="dialog" aria-modal="false" aria-label={title} data-testid={testId}
      onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); onClose(); } }}
      className="absolute bottom-14 left-3 z-30 flex max-h-[calc(100%-72px)] w-[min(440px,calc(100%-24px))] flex-col gap-2 overflow-y-auto rounded-[20px] border-2 border-black bg-white p-3 text-black shadow-[0_4px_0_0_#000]"
    >
      <header className="flex items-center gap-2">
        <h2 className="min-w-0 flex-1 truncate text-[15px] font-semibold">{title}</h2>
        <p role="status" aria-live="polite" className={`flex items-center gap-1.5 text-[12px] ${state.phase === 'error' ? 'text-[#C4281A]' : 'text-[#4A4E55]'}`}>
          {state.phase === 'live' && <span aria-hidden="true" className="h-2 w-2 rounded-full bg-[#1F9D55]" />}
          {stateText(state)}
        </p>
        <button type="button" aria-label="Close" onClick={onClose} className={ICON_BTN_SM}><X size={16} /></button>
      </header>
      {children}
    </section>
  );
}
