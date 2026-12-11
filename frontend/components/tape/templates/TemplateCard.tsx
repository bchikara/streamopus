'use client';

import { useState } from 'react';
import { Clapperboard, Film, LayoutTemplate, Loader2, Trash2 } from 'lucide-react';
import { BTN_DANGER_SM, BTN_PRIMARY_SM, BTN_SECONDARY, CHIP, ICON_BTN_SM } from '../ui';
import { KIND_LABEL, type LibraryTemplate } from '@/lib/templates/libraryApi';

const ICON = { setup: Clapperboard, scene: LayoutTemplate, edit: Film } as const;

function when(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
}

/**
 * One shared template. Canva's team templates and Figma's team library: the
 * card names what it is, who shared it and when, with "Use" as its one main
 * action. Remove is there only for the person who shared it and for owners
 * and admins, as an icon that turns into an inline "Remove for everyone?"
 * (Linear's inline confirm; no modal, never window.confirm).
 */
export function TemplateCard({ t, canRemove, busy, onUse, onRemove }: {
  t: LibraryTemplate; canRemove: boolean; busy: boolean; onUse: () => void; onRemove: () => void;
}) {
  const [asking, setAsking] = useState(false);
  const Icon = ICON[t.kind];
  const detail = t.kind === 'edit' ? 'A look for edits: captions, titles, sound, colour' : `${t.sceneCount ?? 0} scene${t.sceneCount === 1 ? '' : 's'}`;
  return (
    <li className="flex flex-col rounded-[20px] border-[1.5px] border-black bg-white p-4" data-testid="shared-template">
      <div className="flex items-start gap-3">
        <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-[#F6F7F8]" aria-hidden><Icon size={18} /></span>
        <div className="min-w-0 flex-1">
          <p className="truncate text-[16px] font-semibold text-black">{t.name}</p>
          <p className="mt-0.5 text-[13px] text-[#4A4E55]">{detail}</p>
        </div>
        <span className={CHIP}>{KIND_LABEL[t.kind]}</span>
      </div>
      <p className="mt-3 text-[13px] text-[#6B6F76]">Shared by {t.mine ? 'you' : t.by.name}{when(t.at) ? ` · ${when(t.at)}` : ''}</p>
      <div className="mt-4 flex flex-wrap items-center gap-2">
        {t.kind === 'edit'
          ? <p className="text-[13px] text-[#4A4E55]">Pick it from Templates in any edit.</p>
          : <button type="button" disabled={busy} onClick={onUse} className={BTN_PRIMARY_SM} aria-label={`Use ${t.name}`}>{busy ? <Loader2 size={14} className="animate-spin" aria-hidden /> : null} Use</button>}
        {canRemove && !asking && (
          <button type="button" onClick={() => setAsking(true)} className={`${ICON_BTN_SM} ml-auto`} aria-label={`Remove ${t.name}`} title="Remove from the workspace"><Trash2 size={15} aria-hidden /></button>
        )}
        {canRemove && asking && (
          <div role="group" aria-label="Remove for everyone?" className="ml-auto flex items-center gap-2" onKeyDown={(e) => { if (e.key === 'Escape') setAsking(false); }}>
            <span className="text-[13px] font-medium">Remove for everyone?</span>
            <button type="button" className={BTN_DANGER_SM} onClick={() => { setAsking(false); onRemove(); }}>Remove</button>
            <button type="button" autoFocus className={BTN_SECONDARY} onClick={() => setAsking(false)}>Keep</button>
          </div>
        )}
      </div>
    </li>
  );
}
