'use client';

import { useMemo, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { describeLook, extractTemplate, PART_LABEL, pickParts, type EditTemplate, type TemplatePart } from '@/lib/edit/templates';
import { BTN_PRIMARY_SM, BTN_SECONDARY, CHECKBOX, FOCUS, INPUT, LIST_CARD, SEGMENT, SEGMENTED } from '@/components/tape/ui';
import type { Editor } from '../editor';
import type { Templates } from './useTemplates';

/**
 * "Save this edit's look": Kapwing's "Save as Brand Template" from a finished project, with the
 * parts listed in words and ticked (Linear's "create from" pattern: what you see is what is kept),
 * so nobody wonders whether their episode's words went into it (they never do: only the look).
 */

export const HINT = 'px-1 text-[12px] leading-snug text-[#6B6F76]';

export function SaveForm({ editor, templates, onDone, onCancel }: { editor: Editor; templates: Templates; onDone: (t: EditTemplate) => void; onCancel: () => void }) {
  const look = useMemo(() => extractTemplate(editor.store.doc), [editor.store.doc]);
  const lines = useMemo(() => describeLook(look), [look]);
  const [name, setName] = useState(`${editor.source.show?.trim() || editor.source.title} look`.slice(0, 60));
  const [showOnly, setShowOnly] = useState(true);
  const [parts, setParts] = useState<Set<TemplatePart>>(() => new Set(lines.map((l) => l.part)));
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const toggle = (p: TemplatePart) => setParts((cur) => { const next = new Set(cur); if (next.has(p)) next.delete(p); else next.add(p); return next; });

  const submit = async () => {
    if (!name.trim()) { setProblem('Give the template a name.'); return; }
    if (parts.size === 0) { setProblem('Tick at least one part to keep.'); return; }
    setBusy(true); setProblem('');
    const r = await templates.save(name.trim(), pickParts(look, parts), showOnly);
    setBusy(false);
    if (r.ok) onDone(r.template); else setProblem(r.message);
  };

  return (
    <form className="space-y-3" data-testid="template-save-form" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
      <label className="block space-y-1">
        <span className="px-1 text-[12px] font-semibold">Name</span>
        <input data-testid="template-name" value={name} maxLength={60} onChange={(e) => setName(e.target.value)} className={`${INPUT} !py-2 !text-[14px]`} />
      </label>
      <div className="space-y-1">
        <span className="px-1 text-[12px] font-semibold">Offer it in</span>
        <div role="radiogroup" aria-label="Offer it in" className={SEGMENTED}>
          <button type="button" role="radio" aria-checked={showOnly} onClick={() => setShowOnly(true)} className={`${SEGMENT} flex-1 !px-2 !text-[13px]`}>This show</button>
          <button type="button" role="radio" aria-checked={!showOnly} onClick={() => setShowOnly(false)} className={`${SEGMENT} flex-1 !px-2 !text-[13px]`}>Every show</button>
        </div>
      </div>
      <fieldset className="space-y-1">
        <legend className="px-1 pb-1 text-[12px] font-semibold">What it keeps</legend>
        <ul className={`${LIST_CARD} overflow-hidden !rounded-[16px]`}>
          {lines.map((l) => (
            <li key={l.part}>
              <label className={`flex cursor-pointer items-start gap-2 px-3 py-2 text-[13px] hover:bg-[#F6F7F8] ${FOCUS}`}>
                <input type="checkbox" data-testid="template-save-part" data-part={l.part} checked={parts.has(l.part)} onChange={() => toggle(l.part)} className={`${CHECKBOX} mt-0.5`} />
                <span className="min-w-0"><span className="font-medium">{PART_LABEL[l.part]}</span><span className="block text-[12px] text-[#6B6F76]">{l.text}</span></span>
              </label>
            </li>
          ))}
        </ul>
      </fieldset>
      <p className={HINT}>Only the look is kept: no cuts, words or names from this episode. Titles are kept as places, like the opening at the start and each name when that person first talks.</p>
      {problem && <p role="alert" className="px-1 text-[13px] text-[#C42A14]">{problem}</p>}
      <div className="flex gap-2">
        <button type="submit" disabled={busy} data-testid="template-save" className={`${BTN_PRIMARY_SM} flex-1`}>{busy && <Loader2 size={14} className="animate-spin" aria-hidden />} Save template</button>
        <button type="button" onClick={onCancel} className={`${BTN_SECONDARY} !py-1.5 !text-[13px]`}>Cancel</button>
      </div>
    </form>
  );
}

