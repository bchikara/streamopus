'use client';

import Link from 'next/link';
import { AudioLines, ChevronDown, Image as ImageIcon, Quote } from 'lucide-react';
import { useMenu } from '@/lib/a11y/useMenu';
import { BTN_SECONDARY, MENU, MENU_ITEM } from '../ui';

/**
 * "Make" on the session Overview: the share graphics made from a take, behind
 * one menu instead of a stack of buttons (Descript and Riverside keep these
 * under one "Create" / "Make" entry next to the main action;
 * docs/UX_IMPROVEMENT_BACKLOG.md U2). Thumbnail opens its designer; Quote card
 * and Audiogram open the Moments tab at their section.
 */

export type MakeTarget = 'quote-cards' | 'audiogram-start';

export function SessionMake({ takeId, video, onJump }: { takeId: string; video: boolean; onJump: (to: MakeTarget) => void }) {
  const m = useMenu();
  const jump = (to: MakeTarget) => () => { m.setOpen(false); onJump(to); };
  return (
    <div className="relative">
      <button ref={m.button} type="button" aria-haspopup="menu" aria-expanded={m.open} onClick={() => m.setOpen((o) => !o)} className={`w-full ${BTN_SECONDARY}`}>
        Make <ChevronDown size={15} aria-hidden />
      </button>
      {m.open && (
        <div ref={m.box} role="menu" aria-label="Make" onKeyDown={m.onKeyDown} className={`absolute left-0 right-0 top-full z-20 mt-2 ${MENU}`}>
          {video && <Link role="menuitem" href={`/dashboard/thumbnail/take/${takeId}`} data-testid="take-thumbnail" className={MENU_ITEM}><ImageIcon size={15} aria-hidden /> Thumbnail</Link>}
          <button role="menuitem" type="button" onClick={jump('quote-cards')} className={MENU_ITEM}><Quote size={15} aria-hidden /> Quote card</button>
          <button role="menuitem" type="button" onClick={jump('audiogram-start')} className={MENU_ITEM}><AudioLines size={15} aria-hidden /> Audiogram</button>
        </div>
      )}
    </div>
  );
}
