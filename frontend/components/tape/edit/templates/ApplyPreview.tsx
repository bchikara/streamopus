'use client';

import { useMemo, useState } from 'react';
import { ArrowLeft, Check, Copy, Loader2, RefreshCw, Trash2, X } from 'lucide-react';
import type { Talk } from '@/lib/edit/follow';
import { applyTemplate } from '@/lib/edit/templateApply';
import { describeLook, extractTemplate, pickParts, TEMPLATE_PARTS, type EditTemplate, type TemplatePart } from '@/lib/edit/templates';
import { BTN_PRIMARY, BTN_SECONDARY, CHIP, FOCUS, LIST_CARD } from '@/components/tape/ui';
import { Editable } from '@/components/tape/home/Editable';
import type { Editor } from '../editor';
import { HINT } from './SaveForm';
import { applyIn, contextOf, type Templates } from './useTemplates';

/**
 * One template: what applying it would change in THIS edit, part by part with a tick each, then one
 * Apply (one undo step). Pattern: Descript's layouts apply in place and keep the person's footage
 * and text; Figma's "swap library" lists what will change before it does. Nothing here blocks the
 * editor (it is a panel, not a modal), and after applying it says so and offers Undo, which is the
 * resolved state. Rejected: Riverside's read-only scene templates (people ask to change them), so a
 * built-in has "Make a copy", and an own template can be renamed, trimmed or updated from the edit.
 */

const ROW = `flex cursor-pointer items-start gap-2 px-3 py-2 text-[13px] hover:bg-[#F6F7F8] ${FOCUS}`;
const ICON = `grid h-7 w-7 shrink-0 place-items-center rounded-full text-[#4A4E55] hover:bg-[#F1F2F4] hover:text-black ${FOCUS}`;
const needsTalk = (t: EditTemplate) => t.look.layout?.rule === 'follow' || Boolean(t.look.titles?.some((x) => x.look === 'lower'));

interface Props { editor: Editor; template: EditTemplate; templates: Templates; talks: { talks: Talk[]; ready: boolean }; onBack: () => void; onOpen: (t: EditTemplate) => void }

/** The own template's name, where it is offered, and what is in it (each part can be taken out). */
function OwnDetails({ editor, template: t, templates }: Pick<Props, 'editor' | 'template' | 'templates'>) {
  const [asking, setAsking] = useState(false);
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState('');
  const run = async (key: string, fn: () => Promise<{ ok: boolean; message?: string } | boolean>) => {
    setBusy(key); setProblem('');
    const r = await fn();
    setBusy('');
    if (r === false || (typeof r === 'object' && !r.ok)) setProblem(typeof r === 'object' && r.message ? r.message : 'That did not work. Try again.');
  };
  const parts = describeLook(t.look);
  const without = (p: TemplatePart) => pickParts(t.look, new Set(TEMPLATE_PARTS.filter((x) => x !== p)));
  return (
    <section className="space-y-2">
      <div className="flex items-center gap-1">
        <Editable value={t.name} label={`Name of ${t.name}`} onSave={async (name) => (await templates.update(t.id, { name })).ok} className="min-w-0 flex-1 text-[15px] font-semibold" />
        <button type="button" aria-label={`Delete ${t.name}`} title="Delete" onClick={() => setAsking(true)} className={ICON}><Trash2 size={14} aria-hidden /></button>
      </div>
      {asking && (
        <div role="alertdialog" aria-label={`Delete ${t.name}`} className="flex flex-wrap items-center gap-2 rounded-[14px] bg-white p-2 text-[13px] ring-1 ring-[#E3E5E8]">
          <span className="min-w-0 flex-1">Delete “{t.name}”? Edits made with it keep their look.</span>
          <button type="button" data-testid="template-delete" onClick={() => void run('delete', () => templates.remove(t.id))} className={`rounded-full border-[1.5px] border-black bg-[#FF3B1F] px-3 py-1 font-semibold text-black ${FOCUS}`}>Delete</button>
          <button type="button" onClick={() => setAsking(false)} className={`rounded-full border-[1.5px] border-black bg-white px-3 py-1 font-medium ${FOCUS}`}>Keep</button>
        </div>
      )}
      <label className="flex items-center gap-2 px-1 text-[13px]">
        <input type="checkbox" checked={Boolean(t.showOnly)} onChange={(e) => void run('scope', () => templates.update(t.id, { showOnly: e.target.checked }))} className="h-4 w-4 accent-black" />
        Only offer it in this show
      </label>
      <ul aria-label="In this template" className={`${LIST_CARD} overflow-hidden !rounded-[16px]`}>
        {parts.map((l) => (
          <li key={l.part} className="flex items-center gap-2 px-3 py-1.5 text-[12px]">
            <span className="min-w-0 flex-1"><span className="font-medium">{l.part === 'exportPreset' ? 'Export' : l.text}</span>{l.part === 'exportPreset' && <span className="text-[#6B6F76]"> · {l.text}</span>}</span>
            {parts.length > 1 && <button type="button" aria-label={`Take ${l.text} out of the template`} title="Take out of the template" onClick={() => void run(l.part, () => templates.update(t.id, { look: without(l.part) }))} className={ICON}>{busy === l.part ? <Loader2 size={12} className="animate-spin" aria-hidden /> : <X size={12} aria-hidden />}</button>}
          </li>
        ))}
      </ul>
      <button type="button" data-testid="template-update" onClick={() => void run('update', () => templates.update(t.id, { look: pickParts(extractTemplate(editor.store.doc), new Set(parts.map((l) => l.part))) }))} className={`${BTN_SECONDARY} w-full !py-1.5 !text-[13px]`}>
        {busy === 'update' ? <Loader2 size={14} className="animate-spin" aria-hidden /> : <RefreshCw size={14} aria-hidden />} Update from this edit
      </button>
      {problem && <p role="alert" className="px-1 text-[13px] text-[#C42A14]">{problem}</p>}
    </section>
  );
}

function CopyBuiltin({ template: t, templates, onOpen }: Pick<Props, 'template' | 'templates' | 'onOpen'>) {
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const copy = async () => {
    setBusy(true); setProblem('');
    const r = await templates.save(`${t.name} (mine)`, t.look, false, t.id.replace('builtin:', ''));
    setBusy(false);
    if (r.ok) onOpen(r.template); else setProblem(r.message);
  };
  return (
    <div className="space-y-1">
      <button type="button" data-testid="template-copy" onClick={() => void copy()} disabled={busy} className={`${BTN_SECONDARY} w-full !py-1.5 !text-[13px]`}>{busy ? <Loader2 size={14} className="animate-spin" aria-hidden /> : <Copy size={14} aria-hidden />} Make a copy to change it</button>
      {problem && <p role="alert" className="px-1 text-[13px] text-[#C42A14]">{problem}</p>}
    </div>
  );
}

export function ApplyPreview({ editor, template: t, templates, talks, onBack, onOpen }: Props) {
  const doc = editor.store.doc;
  const waiting = needsTalk(t) && !talks.ready;
  const changes = useMemo(() => applyTemplate(doc, t.look, contextOf(editor, talks.talks)).changes, [doc, t.look, editor, talks.talks]);
  const [off, setOff] = useState<Set<TemplatePart>>(new Set());
  const [applied, setApplied] = useState(false);
  const picked = new Set(changes.map((c) => c.part).filter((p) => !off.has(p)));
  const toggle = (p: TemplatePart) => setOff((cur) => { const next = new Set(cur); if (next.has(p)) next.delete(p); else next.add(p); return next; });
  const apply = () => { if (applyIn(editor, t, talks.talks, picked) > 0) setApplied(true); };

  return (
    <div className="space-y-4 p-3" data-testid="template-preview" data-template={t.id}>
      <button type="button" onClick={onBack} className={`inline-flex items-center gap-1 rounded-full px-2 py-1 text-[13px] font-medium hover:bg-[#F1F2F4] ${FOCUS}`}><ArrowLeft size={14} aria-hidden /> Templates</button>
      {t.builtin ? (
        <div className="space-y-1 px-1">
          <div className="flex items-center gap-2"><h3 className="text-[15px] font-semibold">{t.name}</h3><span className={CHIP}>Built in</span></div>
          <p className="text-[12px] leading-snug text-[#6B6F76]">{t.hint}</p>
        </div>
      ) : t.mine === false ? (
        <div className="flex items-center gap-2 px-1"><h3 className="text-[15px] font-semibold">{t.name}</h3><span className={CHIP}>Shared with the team</span></div>
      ) : <OwnDetails editor={editor} template={t} templates={templates} />}

      <section className="space-y-1.5" aria-live="polite">
        <h3 className="px-1 text-[12px] font-semibold">{applied ? 'Applied' : 'What changes in this edit'}</h3>
        {applied ? (
          <div className="flex items-center gap-2 rounded-[16px] bg-white px-3 py-2.5 text-[13px] ring-1 ring-[#E3E5E8]" data-testid="template-applied">
            <span className="grid h-5 w-5 place-items-center rounded-full bg-black text-[#C7F000]" aria-hidden><Check size={12} strokeWidth={3} /></span>
            <span className="min-w-0 flex-1">{t.name} is on this edit.</span>
            {editor.store.canUndo && <button type="button" onClick={() => { editor.store.undo(); setApplied(false); }} className={`rounded-full border-[1.5px] border-black bg-white px-3 py-1 font-medium ${FOCUS}`}>Undo</button>}
          </div>
        ) : waiting ? (
          <p className="flex items-center gap-2 px-1 text-[13px] text-[#4A4E55]"><Loader2 size={14} className="animate-spin" aria-hidden /> Finding who talks when, for names and layout…</p>
        ) : changes.length === 0 ? (
          <p className="px-1 text-[13px] text-[#4A4E55]" data-testid="template-nothing">This edit already has this look.</p>
        ) : (
          <ul className={`${LIST_CARD} overflow-hidden !rounded-[16px]`}>
            {changes.map((c) => (
              <li key={c.part}>
                <label className={ROW}>
                  <input type="checkbox" data-testid="template-change" data-part={c.part} checked={!off.has(c.part)} onChange={() => toggle(c.part)} className="mt-0.5 h-4 w-4 accent-black" />
                  <span className="min-w-0"><span className="font-medium">{c.label}</span><span className="block text-[12px] text-[#6B6F76]">{c.detail}</span></span>
                </label>
              </li>
            ))}
          </ul>
        )}
        {!applied && changes.length > 0 && <p className={HINT}>Your cuts, words, word fixes and anything you added stay. One Undo takes it all back.</p>}
      </section>
      {!applied && changes.length > 0 && (
        <button type="button" data-testid="template-apply" disabled={waiting || picked.size === 0} onClick={apply} className={`${BTN_PRIMARY} w-full`}>Apply to this edit</button>
      )}
      {t.builtin && <CopyBuiltin template={t} templates={templates} onOpen={onOpen} />}
    </div>
  );
}
