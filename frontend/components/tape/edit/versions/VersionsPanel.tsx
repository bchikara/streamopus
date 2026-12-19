'use client';

import { useCallback, useEffect, useState, type FormEvent, type KeyboardEvent } from 'react';
import { History, Loader2 } from 'lucide-react';
import { spoken, type EditDoc } from '@/lib/edit/doc';
import { versionSummaryLine } from '@/lib/edit/versionDiff';
import { deleteVersion, getVersion, listVersions, renameVersion, saveVersion, type VersionSummary } from '@/lib/edit/versionsApi';
import { BTN_PRIMARY_SM, BTN_SECONDARY, CHIP, FOCUS, INPUT, LIST_CARD } from '@/components/tape/ui';
import type { Editor } from '../editor';
import { ComparePanel } from './ComparePanel';
import { restoreWholeVersion, versionTitle as title } from './restore';

/**
 * Versions of the edit: Google Docs' and Figma's version history, for the
 * first need in docs/editor/EDITOR_RESEARCH.txt (never lose work). Cue keeps
 * versions by itself (every ten minutes of editing, before big one-shot
 * changes, before a restore) and the person can save named ones ("Before
 * clean-up"). Picking a version says what it would change in plain words
 * before anything happens; restoring keeps the current edit as a version
 * first and is one undo step. Deleting asks once, inline (Linear, GitHub).
 * Compare (ComparePanel.tsx) shows what changed between a version and now, or
 * two versions, word by word and part by part.
 */

/** The side panel for versions (its id in panels.ts). */
export const VERSIONS_PANEL = 'versions';
const SMALL = `rounded-full border-[1.5px] border-black bg-white px-3 py-1 text-[12px] font-medium hover:bg-[#F6F7F8] disabled:opacity-40 ${FOCUS}`;
const when = (iso: string) => new Date(iso).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });

function SaveForm({ editor, onSaved }: { editor: Editor; onSaved: () => void }) {
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const clean = name.trim();
    if (!clean || busy) return;
    setBusy(true);
    const flushed = await editor.store.flush();
    const r = flushed.ok ? await saveVersion(editor.editId, clean) : { ok: false, message: 'Your latest changes are not saved yet, so the version would miss them. Try again in a moment.' };
    setBusy(false);
    if (!r.ok) { editor.store.say(r.message ?? 'Could not save the version.'); return; }
    setName('');
    editor.store.say(`Saved the version “${clean}”`);
    onSaved();
  };
  return (
    <form onSubmit={(e) => void submit(e)} className="space-y-2">
      <label className="block text-[12px] font-medium text-[#4A4E55]" htmlFor="edit-version-name">Save this edit as a version</label>
      <input id="edit-version-name" data-testid="edit-version-name" value={name} maxLength={120} onChange={(e) => setName(e.target.value)} placeholder="Name it, e.g. Before clean-up" className={`${INPUT} !py-2 !text-[14px]`} />
      <button type="submit" disabled={!name.trim() || busy} className={`${BTN_PRIMARY_SM} w-full`}>{busy ? <Loader2 size={14} className="animate-spin" aria-hidden /> : null} Save version</button>
    </form>
  );
}

/** The open version: what it would change, restore, rename, delete. */
function Opened({ editor, v, onChanged, onCompare }: { editor: Editor; v: VersionSummary; onChanged: () => void; onCompare: () => void }) {
  const { store, source } = editor;
  const [doc, setDoc] = useState<EditDoc | null | 'failed'>(null);
  const [mode, setMode] = useState<'' | 'rename' | 'delete' | 'busy'>('');
  const cancelOnEscape = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setMode(''); } };
  const [name, setName] = useState(v.name);
  useEffect(() => { let alive = true; void getVersion(editor.editId, v.id).then((got) => { if (alive) setDoc(got ? got.doc : 'failed'); }); return () => { alive = false; }; }, [editor.editId, v.id]);
  const restore = async () => {
    setMode('busy');
    const ok = await restoreWholeVersion(editor, v);
    setMode('');
    if (ok) onChanged();
  };
  const rename = async (e: FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    setMode('busy');
    const ok = await renameVersion(editor.editId, v.id, name.trim());
    setMode('');
    if (!ok) store.say('Could not rename it.'); else onChanged();
  };
  const remove = async () => {
    setMode('busy');
    const ok = await deleteVersion(editor.editId, v.id);
    setMode('');
    if (!ok) store.say('Could not delete it.'); else { store.say(`Deleted the version “${title(v)}”`); onChanged(); }
  };
  return (
    <div data-testid="edit-version-open" className="space-y-2 bg-[#F7F8F9] px-3 pb-3 pt-2">
      <p data-testid="edit-version-diff" className="text-[13px] leading-snug text-[#2B2E33]">
        {doc === null ? 'Looking at what it would change…' : doc === 'failed' ? 'This version could not be read.' : `Compared with now: ${versionSummaryLine(doc, store.doc, source.duration)}.`}
      </p>
      {mode === 'rename' ? (
        <form onSubmit={(e) => void rename(e)} onKeyDown={cancelOnEscape} className="flex gap-1.5">
          <input aria-label="Version name" value={name} maxLength={120} autoFocus onChange={(e) => setName(e.target.value)} className={`${INPUT} !py-1.5 !text-[13px]`} />
          <button type="submit" className={SMALL}>Save</button>
          <button type="button" onClick={() => setMode('')} className={SMALL}>Cancel</button>
        </form>
      ) : mode === 'delete' ? (
        <div role="alertdialog" aria-label="Delete this version" onKeyDown={cancelOnEscape} className="space-y-1.5">
          <p className="text-[13px]">Delete this version? It cannot be brought back.</p>
          <div className="flex gap-1.5">
            <button type="button" data-testid="edit-version-delete-yes" onClick={() => void remove()} className={`${SMALL} !border-[#C42A14] !text-[#C42A14]`}>Delete</button>
            <button type="button" onClick={() => setMode('')} className={SMALL} autoFocus>Keep</button>
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap gap-1.5">
          <button type="button" data-testid="edit-version-restore" disabled={v.current || mode === 'busy' || doc === 'failed'} onClick={() => void restore()} className={`${BTN_SECONDARY} !px-3 !py-1 !text-[12px] !font-semibold`}>{v.current ? 'This is the edit now' : 'Restore this version'}</button>
          <button type="button" data-testid="edit-version-compare-open" disabled={v.current || doc === 'failed'} onClick={onCompare} className={SMALL}>Compare with now</button>
          <button type="button" onClick={() => setMode('rename')} className={SMALL}>{v.auto ? 'Name it' : 'Rename'}</button>
          <button type="button" onClick={() => setMode('delete')} className={SMALL}>Delete</button>
        </div>
      )}
      {!v.current && mode === '' && <p className="text-[12px] text-[#6B6F76]">Restoring keeps what you have now as a version first, then adds this one as a new version.</p>}
    </div>
  );
}

export function VersionsPanel({ editor }: { editor: Editor }) {
  const [versions, setVersions] = useState<VersionSummary[] | null | 'failed'>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [comparing, setComparing] = useState<string | null>(null);
  const savedRev = editor.store.saved.rev;
  const load = useCallback(() => { void listVersions(editor.editId).then((v) => setVersions(v ?? 'failed')); }, [editor.editId]);
  useEffect(() => { load(); }, [load, savedRev]);
  if (comparing && Array.isArray(versions)) return <ComparePanel editor={editor} versions={versions} first={comparing} onClose={() => setComparing(null)} onChanged={load} />;
  return (
    <div className="space-y-4 p-3">
      <SaveForm editor={editor} onSaved={load} />
      <p className="px-1 text-[12px] leading-snug text-[#6B6F76]">Cue also keeps a version by itself every 10 minutes while you edit and before big changes like removing all silences.</p>
      <section aria-label="Versions">
        <h3 className="mb-1.5 flex items-center gap-1.5 px-1 text-[12px] font-semibold text-[#6B6F76]"><History size={13} aria-hidden /> Versions</h3>
        {versions === null && <p className="px-1 text-[13px] text-[#6B6F76]">Loading…</p>}
        {versions === 'failed' && <p className="px-1 text-[13px] text-[#6B6F76]">The versions could not be loaded. <button type="button" onClick={load} className={`underline ${FOCUS}`}>Try again</button></p>}
        {Array.isArray(versions) && versions.length === 0 && <p className="px-1 text-[13px] leading-snug text-[#4A4E55]">No versions yet. The first one is kept as soon as you change something.</p>}
        {Array.isArray(versions) && versions.length > 0 && (
          <ul className={`${LIST_CARD} overflow-hidden !rounded-[16px]`}>
            {versions.map((v) => (
              <li key={v.id}>
                <button type="button" data-testid="edit-version" data-auto={v.auto} aria-expanded={open === v.id} onClick={() => setOpen(open === v.id ? null : v.id)} className={`flex w-full items-start gap-2 px-3 py-2 text-left ${open === v.id ? 'bg-[#EAF9A6]' : 'hover:bg-[#F6F7F8]'} ${FOCUS}`}>
                  <span className="min-w-0 flex-1">
                    <span className={`block truncate text-[13px] ${v.auto ? 'text-[#2B2E33]' : 'font-semibold'}`}>{title(v)}</span>
                    <span className="block text-[12px] tabular-nums text-[#6B6F76]">{when(v.createdAt)} · {spoken(v.duration)} long</span>
                    {v.summary && v.summary.length > 0 && <span data-testid="edit-version-summary" className="block text-[12px] text-[#2B2E33]">{v.summary.join(', ')}</span>}
                  </span>
                  {v.current && <span className={CHIP}>Now</span>}
                </button>
                {open === v.id && <Opened editor={editor} v={v} onChanged={load} onCompare={() => setComparing(v.id)} />}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
