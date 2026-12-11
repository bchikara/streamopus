'use client';

import { useCallback, useEffect, useState, type FormEvent, type KeyboardEvent } from 'react';
import { History } from 'lucide-react';
import { BTN_SECONDARY, CHIP, FOCUS, INPUT, LIST_CARD, SEGMENT, SEGMENTED } from '../ui';
import {
  deleteDocVersion, listDocVersions, nameCurrent, renameDocVersion, restoreDocVersion, versionTitle,
  type DocHistory, type DocVersionRow, type VersionKind,
} from '@/lib/versions/versionsApi';

/**
 * Version history of a setup, a post or a webinar page (collab-versions).
 * Patterns: Figma's version history (automatic versions as you work, named
 * ones pinned, a "named only" filter, Restore adds a new current version so
 * nothing is lost) and Google Docs' "Name current version". Each row says
 * what changed in a few words ("3 scenes changed, Lower third text"), so a
 * person can find the version without opening each one. Restore asks in
 * place (no modal) and the list shows the result as the new top row.
 */

const SMALL = `rounded-full border-[1.5px] border-black bg-white px-3 py-1 text-[12px] font-medium hover:bg-[#F6F7F8] disabled:opacity-50 ${FOCUS}`;

function when(iso: string): string {
  const d = new Date(iso);
  const today = new Date().toDateString() === d.toDateString();
  return today ? d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : d.toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
}

function Row({ v, canEdit, act }: { v: DocVersionRow; canEdit: boolean; act: (what: 'restore' | 'rename' | 'delete', name?: string) => Promise<boolean> }) {
  const [mode, setMode] = useState<'' | 'restore' | 'rename' | 'delete' | 'busy'>('');
  const [name, setName] = useState(v.name);
  const cancel = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.preventDefault(); setMode(''); } };
  const run = async (what: 'restore' | 'rename' | 'delete', n?: string) => { setMode('busy'); const ok = await act(what, n); if (!ok) setMode(''); };
  const submit = (e: FormEvent) => { e.preventDefault(); void run('rename', name.trim()); };
  if (!canEdit) return null;
  if (mode === 'restore') {
    return (
      <div role="alertdialog" aria-label={`Restore ${versionTitle(v)}?`} onKeyDown={cancel} className="space-y-1.5">
        <p className="text-[13px]">Restore {versionTitle(v)}? It comes back as a new version; every version after it stays in the history.</p>
        <div className="flex gap-1.5">
          <button type="button" data-testid="version-restore-yes" onClick={() => void run('restore')} className={`${SMALL} !bg-[#C7F000]`}>Restore</button>
          <button type="button" autoFocus onClick={() => setMode('')} className={SMALL}>Cancel</button>
        </div>
      </div>
    );
  }
  if (mode === 'rename') {
    return (
      <form onSubmit={submit} onKeyDown={cancel} className="flex gap-1.5">
        <input aria-label="Version name" value={name} maxLength={120} autoFocus onChange={(e) => setName(e.target.value)} className={`${INPUT} !py-1.5 !text-[13px]`} />
        <button type="submit" className={SMALL}>Save</button>
        <button type="button" onClick={() => setMode('')} className={SMALL}>Cancel</button>
      </form>
    );
  }
  if (mode === 'delete') {
    return (
      <div role="alertdialog" aria-label="Delete this version?" onKeyDown={cancel} className="flex flex-wrap items-center gap-1.5 text-[13px]">
        Delete this version? It cannot be brought back.
        <button type="button" onClick={() => void run('delete')} className={`${SMALL} !border-[#C42A14] !text-[#C42A14]`}>Delete</button>
        <button type="button" autoFocus onClick={() => setMode('')} className={SMALL}>Keep</button>
      </div>
    );
  }
  return (
    <div className="flex flex-wrap gap-1.5">
      <button type="button" data-testid="version-restore" disabled={v.current || mode === 'busy'} onClick={() => setMode('restore')} className={SMALL}>{v.current ? 'This is it now' : 'Restore'}</button>
      <button type="button" onClick={() => setMode('rename')} className={SMALL}>{v.name ? 'Rename' : 'Name it'}</button>
      <button type="button" onClick={() => setMode('delete')} className={SMALL}>Delete</button>
    </div>
  );
}

function NameForm({ onName }: { onName: (name: string) => Promise<boolean> }) {
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    setBusy(true);
    if (await onName(name.trim())) setName('');
    setBusy(false);
  };
  return (
    <form onSubmit={(e) => void submit(e)} className="flex gap-2">
      <input aria-label="Name the current version" data-testid="version-name-input" value={name} maxLength={120} onChange={(e) => setName(e.target.value)} placeholder="Name the current version" className={`${INPUT} !py-2`} />
      <button type="submit" disabled={busy || !name.trim()} className={`${BTN_SECONDARY} shrink-0 whitespace-nowrap`}>Save version</button>
    </form>
  );
}

export function VersionHistory({ kind, id, refreshKey, onRestored }: { kind: VersionKind; id: string; refreshKey?: unknown; onRestored?: () => void }) {
  const [history, setHistory] = useState<DocHistory | null | 'failed'>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [named, setNamed] = useState(false);
  const [note, setNote] = useState<{ text: string; bad: boolean } | null>(null);
  const load = useCallback(() => { void listDocVersions(kind, id).then((h) => setHistory(h ?? 'failed')); }, [kind, id]);
  useEffect(() => { load(); }, [load, refreshKey]);
  const after = (r: { ok: boolean; message?: string }, good: string): boolean => {
    setNote(r.ok ? { text: good, bad: false } : { text: r.message ?? 'Something went wrong.', bad: true });
    if (r.ok) load();
    return r.ok;
  };
  const act = (v: DocVersionRow) => async (what: 'restore' | 'rename' | 'delete', name?: string): Promise<boolean> => {
    if (what === 'restore') {
      const ok = after(await restoreDocVersion(kind, id, v.id), `Restored ${versionTitle(v)} as a new version.`);
      if (ok) { setOpen(null); onRestored?.(); }
      return ok;
    }
    if (what === 'rename') return after(await renameDocVersion(kind, id, v.id, name ?? ''), 'Saved.');
    return after(await deleteDocVersion(kind, id, v.id), 'Deleted.');
  };
  const list = Array.isArray((history as DocHistory | null)?.versions) ? (history as DocHistory).versions.filter((v) => !named || v.name) : [];
  return (
    <section aria-label="Version history" data-testid="version-history" className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="flex items-center gap-1.5 text-[15px] font-semibold"><History size={16} aria-hidden /> Version history</h2>
        <div role="radiogroup" aria-label="Show" className={`${SEGMENTED} ml-auto !p-0.5`}>
          {[['All', false], ['Named only', true]].map(([label, value]) => (
            <button key={String(label)} type="button" role="radio" aria-checked={named === value} onClick={() => setNamed(Boolean(value))} className={`${SEGMENT} !px-3 !py-1 !text-[13px]`}>{label}</button>
          ))}
        </div>
      </div>
      {history !== null && history !== 'failed' && history.canEdit && <NameForm onName={async (n) => after(await nameCurrent(kind, id, n), `Saved “${n}”.`)} />}
      <p role="status" className={`min-h-[1em] text-[13px] ${note?.bad ? 'text-[#C42A14]' : 'text-[#4A4E55]'}`}>{note?.text ?? ''}</p>
      {history === null && <p className="text-[13px] text-[#6B6F76]">Loading…</p>}
      {history === 'failed' && <p className="text-[13px] text-[#6B6F76]">The history could not be loaded. <button type="button" onClick={load} className={`underline ${FOCUS}`}>Try again</button></p>}
      {history !== null && history !== 'failed' && list.length === 0 && <p className="text-[13px] text-[#4A4E55]">{named ? 'No named versions yet.' : 'No versions yet. Cue keeps one as soon as something changes.'}</p>}
      {list.length > 0 && (
        <ul className={`${LIST_CARD} overflow-hidden !rounded-[16px]`}>
          {list.map((v) => (
            <li key={v.id} data-testid="version-row" data-seq={v.seq}>
              <button type="button" aria-expanded={open === v.id} onClick={() => setOpen(open === v.id ? null : v.id)} className={`flex w-full items-start gap-2 px-3 py-2.5 text-left ${open === v.id ? 'bg-[#EAF9A6]' : 'hover:bg-[#F6F7F8]'} ${FOCUS}`}>
                <span className="min-w-0 flex-1">
                  <span className={`block truncate text-[14px] ${v.name ? 'font-semibold' : ''}`}>{versionTitle(v)}</span>
                  <span className="block text-[12px] text-[#6B6F76]">{when(v.createdAt)} · {v.author}</span>
                  {v.summary.length > 0 && <span data-testid="version-summary" className="mt-0.5 block text-[13px] text-[#2B2E33]">{v.summary.join(', ')}</span>}
                </span>
                {v.current && <span className={CHIP}>Now</span>}
              </button>
              {open === v.id && <div className="bg-[#F7F8F9] px-3 pb-3 pt-1"><Row v={v} canEdit={(history as DocHistory).canEdit} act={act(v)} /></div>}
            </li>
          ))}
        </ul>
      )}
      {history !== null && history !== 'failed' && history.limits.versionDays > 0 && (
        <p className="text-[12px] text-[#6B6F76]">Your plan keeps automatic versions for {history.limits.versionDays} days and up to {history.limits.namedVersions} named versions.</p>
      )}
    </section>
  );
}
