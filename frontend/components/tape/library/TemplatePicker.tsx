'use client';

import { useEffect, useRef, useState } from 'react';
import { ChevronDown, FilePlus2, LayoutTemplate, Loader2 } from 'lucide-react';
import { BUILTIN_TEMPLATES } from '@/lib/edit/templateBuiltins';
import type { EditTemplate } from '@/lib/edit/templates';
import { listTemplates } from '@/lib/edit/templatesApi';
import { FOCUS, MENU, MENU_ITEM } from '../ui';

/**
 * "New edit from a template" under a take's Edit button. The Edit button stays one click (it opens
 * or starts a plain edit, as Riverside's does); this smaller choice is for starting another cut of
 * the take in a show's look. Pattern: the Setups starting points and Canva's "create a design"
 * menu: a short list, the person's own templates first, then the built-in starting points; picking
 * one makes the edit and opens it with the template applied (one undo step there).
 */

interface Props { takeId: string; busy: boolean; onPick: (templateId: string | null) => void }

export function TemplatePicker({ takeId, busy, onPick }: Props) {
  const [open, setOpen] = useState(false);
  const [own, setOwn] = useState<EditTemplate[] | null>(null);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open || own) return;
    let alive = true;
    void listTemplates({ recordingId: takeId }).then((list) => { if (alive) setOwn(list ?? []); });
    return () => { alive = false; };
  }, [open, own, takeId]);
  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => { if (box.current && !box.current.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', away);
    document.addEventListener('keydown', esc);
    return () => { document.removeEventListener('mousedown', away); document.removeEventListener('keydown', esc); };
  }, [open]);

  const pick = (id: string | null) => { setOpen(false); onPick(id); };
  const item = (t: EditTemplate) => (
    <button key={t.id} type="button" role="menuitem" data-testid="new-edit-template" data-template={t.id} onClick={() => pick(t.id)} className={MENU_ITEM}>
      <LayoutTemplate size={15} aria-hidden className="shrink-0" />
      <span className="min-w-0 flex-1 truncate">{t.name}</span>
    </button>
  );
  return (
    <div ref={box} className="relative">
      <button type="button" data-testid="new-edit-from-template" aria-haspopup="menu" aria-expanded={open} disabled={busy} onClick={() => setOpen((v) => !v)} className={`inline-flex items-center gap-1 rounded-full px-2 py-1 text-[13px] font-medium text-[#4A4E55] hover:bg-[#F1F2F4] hover:text-black disabled:opacity-50 ${FOCUS}`}>
        {busy ? <Loader2 size={14} className="animate-spin" aria-hidden /> : <FilePlus2 size={14} aria-hidden />} New edit from a template <ChevronDown size={13} aria-hidden />
      </button>
      {open && (
        <div role="menu" aria-label="Start a new edit" className={`${MENU} absolute left-0 top-full z-20 mt-1 max-h-[320px] w-[260px] overflow-y-auto`}>
          <button type="button" role="menuitem" onClick={() => pick(null)} className={MENU_ITEM}><FilePlus2 size={15} aria-hidden className="shrink-0" /> Blank edit</button>
          {own === null ? <p className="px-3 py-2 text-[12px] text-[#6B6F76]">Loading your templates…</p> : own.length > 0 && (
            <>
              <p className="px-3 pb-0.5 pt-2 text-[11px] font-semibold uppercase tracking-wide text-[#6B6F76]">Your templates</p>
              {own.map(item)}
            </>
          )}
          <p className="px-3 pb-0.5 pt-2 text-[11px] font-semibold uppercase tracking-wide text-[#6B6F76]">Starting points</p>
          {BUILTIN_TEMPLATES.map(item)}
        </div>
      )}
    </div>
  );
}
