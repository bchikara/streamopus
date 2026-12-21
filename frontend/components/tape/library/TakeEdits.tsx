'use client';

import { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { Copy, Loader2, Scissors, Sparkles, Trash2, Upload } from 'lucide-react';
import { cleanupTask, openAskCue } from '@/lib/agent/view';
import { createEdit, deleteEdit, duplicateEdit, listEdits, saveEdit, type EditSummary } from '@/lib/edit/api';
import { Editable } from '../home/Editable';
import { BTN_DANGER_SM, BTN_PRIMARY, BTN_SECONDARY, FOCUS, LIST_CARD } from '../ui';
import { useFocusScope, useFocusWhen } from '@/lib/a11y/useFocusScope';
import { length } from './data';
import { TemplatePicker } from './TemplatePicker';
import { ApprovalBadge } from '../approvals/ApprovalBadge';

/**
 * The way into the editor from a take. One button: it opens the take's most
 * recent edit, or starts one when there is none (Riverside's "Edit" on a
 * recording does the same; nobody should have to name a project first).
 * Once a take has more than one edit they are listed under the button to
 * open, rename, copy or delete (Riverside's Edits tab, kept small).
 */

const ICON = `grid h-8 w-8 shrink-0 place-items-center rounded-full text-[#4A4E55] hover:bg-[#F1F2F4] hover:text-black disabled:opacity-40 ${FOCUS}`;
const day = (iso: string) => new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });

interface RowProps { edit: EditSummary; busy: boolean; onRename: (name: string) => Promise<boolean>; onCopy: () => void; onDelete: () => void }

function EditRow({ edit: e, busy, onRename, onCopy, onDelete }: RowProps) {
  const [asking, setAsking] = useState(false);
  const back = useFocusWhen(!asking);
  const box = useFocusScope(asking, () => setAsking(false), { trap: false, restore: false });
  if (asking) {
    return (
      <li className="px-3 py-2">
        <div ref={box} role="alertdialog" aria-label={`Delete ${e.name}`} className="flex flex-wrap items-center gap-2 text-[13px]">
          <span className="min-w-0 flex-1">Move “{e.name}” to the Trash? The take itself stays. You can restore it for 30 days.</span>
          <button type="button" onClick={onDelete} disabled={busy} className={BTN_DANGER_SM}>Move to Trash</button>
          <button type="button" data-autofocus onClick={() => setAsking(false)} className={`rounded-full border-[1.5px] border-black bg-white px-3 py-1 font-medium ${FOCUS}`}>Keep</button>
        </div>
      </li>
    );
  }
  return (
    <li className="flex items-center gap-1 px-3 py-2">
      <div className="min-w-0 flex-1">
        <Editable value={e.name} label={`Name of ${e.name}`} onSave={onRename} className="text-[14px] font-medium" />
        <p className="flex items-center gap-1.5 text-[12px] text-[#6B6F76]">{length(e.duration)} · changed {day(e.updatedAt)} <ApprovalBadge status={e.approval} hideDraft /></p>
      </div>
      <Link href={`/dashboard/edit/${e.id}`} className={`rounded-full border-[1.5px] border-black bg-white px-3 py-1 text-[13px] font-medium hover:bg-[#F6F7F8] ${FOCUS}`} aria-label={`Open ${e.name}`}>Open</Link>
      <Link href={`/dashboard/edit/${e.id}?export=1`} data-testid="take-edit-exports" aria-label={e.readyExports > 0 ? `Export ${e.name}. ${e.readyExports} finished ${e.readyExports === 1 ? 'export' : 'exports'} to download` : `Export ${e.name}`} title={e.readyExports > 0 ? `Export and downloads (${e.readyExports} ready)` : 'Export'} className={e.readyExports > 0 ? `inline-flex h-8 shrink-0 items-center gap-1 rounded-full px-2 text-[12px] font-semibold tabular-nums text-black hover:bg-[#F1F2F4] ${FOCUS}` : ICON}>
        <Upload size={14} aria-hidden />{e.readyExports > 0 && <span aria-hidden>{e.readyExports}</span>}
      </Link>
      <button type="button" onClick={onCopy} disabled={busy} aria-label={`Duplicate ${e.name}`} title="Duplicate" className={ICON}>{busy ? <Loader2 size={14} className="animate-spin" aria-hidden /> : <Copy size={14} aria-hidden />}</button>
      <button ref={back} type="button" onClick={() => setAsking(true)} aria-label={`Delete ${e.name}`} title="Delete" className={ICON}><Trash2 size={14} aria-hidden /></button>
    </li>
  );
}

const newestFirst = (list: EditSummary[]) => [...list].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));

export function TakeEdits({ takeId, main }: { takeId: string; /** Draw the button as the area's main action. */ main: boolean }) {
  const router = useRouter();
  const [edits, setEdits] = useState<EditSummary[] | null>(null);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    const list = await listEdits(takeId);
    if (list) setEdits(newestFirst(list));
    return list;
  }, [takeId]);
  useEffect(() => { setEdits(null); setError(''); void load(); }, [load]);

  const open = async () => {
    setBusy('open'); setError('');
    const list = edits ?? (await load());
    if (list?.length) { router.push(`/dashboard/edit/${newestFirst(list)[0].id}`); return; }
    const made = await createEdit(takeId);
    if (made.edit) { router.push(`/dashboard/edit/${made.edit.id}`); return; }
    setBusy(''); setError(made.message || 'The editor could not open this take. Try again.');
  };
  /** Another edit of the take, blank or in a template's look (applied once the editor opens: edit/templates/useTemplateOnOpen.ts). */
  const fresh = async (templateId: string | null) => {
    setBusy('new'); setError('');
    const made = await createEdit(takeId);
    if (made.edit) { router.push(`/dashboard/edit/${made.edit.id}${templateId ? `?template=${encodeURIComponent(templateId)}` : ''}`); return; }
    setBusy(''); setError(made.message || 'The editor could not open this take. Try again.');
  };
  const rename = async (id: string, name: string) => {
    // A rename carries the revision the list came with, so it cannot silently overwrite an open editor.
    const rev = edits?.find((e) => e.id === id)?.rev;
    if (rev === undefined) return false;
    const r = await saveEdit(id, { name, rev });
    if (r.ok) setEdits((cur) => cur && cur.map((e) => (e.id === id ? { ...e, name, rev: r.rev } : e)));
    // Changed somewhere else since the list was read: show what is there now; the next rename goes through.
    else if (r.conflict) void load();
    return r.ok;
  };
  const copy = async (id: string) => {
    setBusy(id); setError('');
    if (!(await duplicateEdit(id))) setError('That edit could not be copied.');
    await load();
    setBusy('');
  };
  const remove = async (id: string) => {
    setBusy(id); setError('');
    if (await deleteEdit(id)) setEdits((cur) => cur && cur.filter((e) => e.id !== id)); else setError('That edit could not be deleted.');
    setBusy('');
  };

  return (
    <div className="space-y-2">
      <button type="button" onClick={() => void open()} disabled={busy === 'open'} className={`w-full ${main ? BTN_PRIMARY : BTN_SECONDARY}`}>
        {busy === 'open' ? <Loader2 size={16} className="animate-spin" aria-hidden /> : <Scissors size={16} aria-hidden />} {edits?.length ? 'Continue editing' : 'Edit'}
      </button>
      <TemplatePicker takeId={takeId} busy={busy === 'new'} onPick={(id) => void fresh(id)} />
      {/* Ask Cue's episode clean up (agent-job-episode-cleanup), Descript Underlord's "do it for me" next to the manual path: the panel opens with the job filled in (this take, its newest edit). */}
      <button type="button" onClick={() => openAskCue({ task: cleanupTask(takeId, edits?.length ? newestFirst(edits)[0].id : null) })} className={`w-full ${BTN_SECONDARY}`} data-testid="take-ask-cue-cleanup">
        <Sparkles size={16} aria-hidden /> Clean up with Ask Cue
      </button>
      {error && <p role="alert" className="text-[13px] text-[#C42A14]">{error}</p>}
      {edits && edits.length > 1 && (
        <ul aria-label="Edits of this take" className={LIST_CARD}>
          {edits.map((e) => <EditRow key={e.id} edit={e} busy={busy === e.id} onRename={(name) => rename(e.id, name)} onCopy={() => void copy(e.id)} onDelete={() => void remove(e.id)} />)}
        </ul>
      )}
    </div>
  );
}
