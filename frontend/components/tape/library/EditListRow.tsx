'use client';

import { useEffect, useRef, useState } from 'react';
import Image from 'next/image';
import Link from 'next/link';
import { AlertTriangle, AudioLines, Check, Copy, Download, ExternalLink, Image as ImageIcon, Loader2, MoreHorizontal, Pencil, RotateCw, Scissors, Trash2 } from 'lucide-react';
import { downloadKind, editedAgo, exportStatus, percent, type EditListRow } from '@/lib/edit/library';
import { FOCUS, MENU, MENU_ITEM } from '../ui';
import { frameUrl, length } from './data';
import { downloadHref } from './editsData';

/**
 * One edit in "All my edits". The row opens the editor (Canva and Kapwing
 * open a project from its card); everything else sits behind one "More" menu
 * so a long list stays calm (Linear's row menu, Riverside's edit card "...").
 * The export status is said in words on the row, because the commonest
 * complaint about project lists is not knowing which export is current.
 * Download stays one click when the last export is ready. Delete asks in
 * place (Linear, GitHub), never with a browser dialog.
 */

const ICON = `grid h-9 w-9 shrink-0 place-items-center rounded-full text-[#4A4E55] hover:bg-[#F1F2F4] hover:text-black ${FOCUS}`;

export interface RowActions {
  rename: (name: string) => Promise<string>;
  duplicate: () => Promise<string>;
  remove: () => Promise<string>;
  exportAgain: () => Promise<string>;
}

function Thumb({ row }: { row: EditListRow }) {
  return (
    <span className="relative block aspect-video w-[112px] shrink-0 overflow-hidden rounded-[12px] bg-[#2B2E33]">
      {row.take.poster && <Image src={frameUrl(row.take.poster)} alt="" fill sizes="112px" unoptimized className="object-cover" />}
      {!row.take.thumbnail && <span className="absolute inset-0 grid place-items-center text-[#C7F000]" aria-hidden>{row.take.audioOnly ? <AudioLines size={24} /> : <Scissors size={22} />}</span>}
      <span className="absolute bottom-1.5 right-1.5 rounded bg-black/70 px-1.5 py-0.5 text-[11px] font-medium tabular-nums text-white">{length(row.duration)}</span>
    </span>
  );
}

export function StatusChip({ row }: { row: EditListRow }) {
  const s = exportStatus(row.exports);
  const base = 'inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-0.5 text-[12px] font-medium';
  if (s.tone === 'rendering') {
    const pct = percent(row.exports.rendering?.progress ?? 0);
    return (
      <span className={`${base} bg-white text-black ring-1 ring-[#E3E5E8]`} title={s.detail}>
        <Loader2 size={12} className="motion-safe:animate-spin" aria-hidden />{s.label}
        <span aria-hidden className="h-1 w-10 overflow-hidden rounded-full bg-[#E3E5E8]"><span className="block h-full bg-[#C7F000]" style={{ width: `${pct}%` }} /></span>
      </span>
    );
  }
  if (s.tone === 'ready') return <span className={`${base} bg-[#C7F000] text-black`} title={s.detail}><Check size={12} aria-hidden />{s.label}</span>;
  if (s.tone === 'outdated') return <span className={`${base} bg-white text-black ring-[1.5px] ring-black`} title={s.detail}><AlertTriangle size={12} aria-hidden />{s.label}</span>;
  return <span className={`${base} text-[#6B6F76]`}>{s.label}</span>;
}

/** The row menu: arrow keys move, Escape closes and gives focus back to the button. */
function useMenu() {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    box.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
    const away = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node) && !button.current?.contains(e.target as Node)) setOpen(false); };
    window.addEventListener('pointerdown', away);
    return () => window.removeEventListener('pointerdown', away);
  }, [open]);
  const onKeyDown = (e: React.KeyboardEvent) => {
    const items = Array.from(box.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? []);
    const at = items.indexOf(document.activeElement as HTMLElement);
    if (e.key === 'Escape') { e.preventDefault(); setOpen(false); button.current?.focus(); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); items[(at + 1) % items.length]?.focus(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); items[(at - 1 + items.length) % items.length]?.focus(); }
    else if (e.key === 'Tab') setOpen(false);
    e.stopPropagation();
  };
  return { open, setOpen, box, button, onKeyDown };
}

function RenameField({ name, onDone }: { name: string; onDone: (next: string | null) => void }) {
  const [draft, setDraft] = useState(name);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => { input.current?.select(); }, []);
  const commit = () => { const next = draft.trim(); onDone(next && next !== name ? next : null); };
  return (
    <input ref={input} value={draft} maxLength={120} aria-label={`New name for ${name}`} onChange={(e) => setDraft(e.target.value)} onBlur={commit}
      onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Enter') { e.preventDefault(); commit(); } if (e.key === 'Escape') { e.preventDefault(); onDone(null); } }}
      className="w-full rounded-[10px] border-[1.5px] border-black bg-white px-2 py-1 text-[16px] font-medium outline-none focus-visible:shadow-[0_0_0_3px_#C7F000] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-[3px] focus-visible:outline-black" />
  );
}

function ConfirmDelete({ row, busy, onDelete, onKeep }: { row: EditListRow; busy: boolean; onDelete: () => void; onKeep: () => void }) {
  const keep = useRef<HTMLButtonElement>(null);
  useEffect(() => { keep.current?.focus(); }, []);
  return (
    <div role="alertdialog" aria-label={`Delete ${row.name}`} className="flex flex-wrap items-center gap-2 rounded-[16px] bg-[#F6F7F8] px-4 py-3 text-[14px]" onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Escape') onKeep(); }}>
      <span className="min-w-0 flex-1">Delete “{row.name}”{row.exports.ready ? ' and its exports' : ''}? The take itself stays.</span>
      <button type="button" onClick={onDelete} disabled={busy} className={`rounded-full border-[1.5px] border-black bg-[#FF3B1F] px-4 py-1.5 font-semibold text-white disabled:opacity-60 ${FOCUS}`}>{busy ? 'Deleting' : 'Delete'}</button>
      <button ref={keep} type="button" onClick={onKeep} className={`rounded-full border-[1.5px] border-black bg-white px-4 py-1.5 font-medium ${FOCUS}`}>Keep</button>
    </div>
  );
}

interface MenuProps { row: EditListRow; busy: boolean; onRename: () => void; onAgain: () => void; onCopy: () => void; onDelete: () => void }

function RowMenu({ row, busy, onRename, onAgain, onCopy, onDelete }: MenuProps) {
  const m = useMenu();
  const dl = downloadKind(row.exports);
  const pick = (fn: () => void) => () => { m.setOpen(false); fn(); };
  return (
    <div className="relative">
      <button ref={m.button} type="button" aria-haspopup="menu" aria-expanded={m.open} aria-label={`More for ${row.name}`} title="More" onClick={() => m.setOpen((o) => !o)} disabled={busy} className={`${ICON} disabled:opacity-40`}>
        {busy ? <Loader2 size={16} className="animate-spin" aria-hidden /> : <MoreHorizontal size={18} aria-hidden />}
      </button>
      {m.open && (
        <div ref={m.box} role="menu" aria-label={`Actions for ${row.name}`} onKeyDown={m.onKeyDown} className={`absolute right-0 top-11 z-20 w-[232px] ${MENU}`}>
          <Link role="menuitem" href={`/dashboard/edit/${row.id}`} className={MENU_ITEM}><Scissors size={15} aria-hidden /> Open in editor</Link>
          <button role="menuitem" type="button" onClick={pick(onRename)} className={MENU_ITEM}><Pencil size={15} aria-hidden /> Rename</button>
          <Link role="menuitem" href={`/dashboard/thumbnail/edit/${row.id}`} className={MENU_ITEM}><ImageIcon size={15} aria-hidden /> Thumbnail</Link>
          {row.exports.last
            ? <button role="menuitem" type="button" onClick={pick(onAgain)} className={MENU_ITEM}><RotateCw size={15} aria-hidden /> Export again</button>
            : <Link role="menuitem" href={`/dashboard/edit/${row.id}?export=1`} className={MENU_ITEM}><Download size={15} aria-hidden /> Export</Link>}
          {dl === 'file' && row.exports.last && <a role="menuitem" href={downloadHref(row.exports.last.id)} className={MENU_ITEM}><Download size={15} aria-hidden /> Download last export</a>}
          {dl === 'editor' && <Link role="menuitem" href={`/dashboard/edit/${row.id}?export=1`} className={MENU_ITEM}><Download size={15} aria-hidden /> Download tracks</Link>}
          <button role="menuitem" type="button" onClick={pick(onCopy)} className={MENU_ITEM}><Copy size={15} aria-hidden /> Duplicate</button>
          <Link role="menuitem" href={`/dashboard/library/${row.take.key}`} className={MENU_ITEM}><ExternalLink size={15} aria-hidden /> Go to the take</Link>
          <div className="my-1 h-px bg-[#E3E5E8]" aria-hidden />
          <button role="menuitem" type="button" onClick={pick(onDelete)} className={`${MENU_ITEM} text-[#C42A14]`}><Trash2 size={15} aria-hidden /> Delete</button>
        </div>
      )}
    </div>
  );
}

export function EditRow({ row, selected, now, actions, onProblem }: { row: EditListRow; selected: boolean; now: number; actions: RowActions; onProblem: (text: string) => void }) {
  const [mode, setMode] = useState<'view' | 'rename' | 'delete'>('view');
  const [busy, setBusy] = useState(false);
  const run = (fn: () => Promise<string>, after?: () => void) => {
    setBusy(true); onProblem('');
    void fn().then((problem) => { setBusy(false); after?.(); if (problem) onProblem(problem); });
  };
  const rename = (next: string | null) => { if (!next) { setMode('view'); return; } run(() => actions.rename(next), () => setMode('view')); };
  const last = row.exports.last;
  if (mode === 'delete') return <li className="py-1"><ConfirmDelete row={row} busy={busy} onDelete={() => run(actions.remove, () => setMode('view'))} onKeep={() => setMode('view')} /></li>;
  return (
    <li data-selected={selected || undefined} data-testid="all-edits-row" className="group grid grid-cols-[112px_minmax(0,1fr)_auto] items-center gap-x-4 gap-y-2 rounded-[16px] p-2 transition-colors hover:bg-[#F5F6F7] data-[selected]:bg-[#F5F6F7]">
      <Link href={`/dashboard/edit/${row.id}`} tabIndex={-1} aria-hidden className="block rounded-[12px]"><Thumb row={row} /></Link>
      <div className="min-w-0">
        {mode === 'rename'
          ? <RenameField name={row.name} onDone={rename} />
          : <Link href={`/dashboard/edit/${row.id}`} data-row-link className={`block truncate rounded-[6px] text-[17px] font-medium hover:underline ${FOCUS}`}>{row.name}</Link>}
        <p className="truncate text-[14px] text-[#6B6F76]">
          {row.show.name} · <Link href={`/dashboard/library/${row.take.key}`} className={`rounded-[4px] hover:text-black hover:underline ${FOCUS}`}>{row.take.name}</Link> · {editedAgo(row.updatedAt, now)}
        </p>
        <div className="mt-1 sm:hidden"><StatusChip row={row} /></div>
      </div>
      <div className="flex items-center gap-1">
        <span className="mr-2 hidden sm:inline-flex"><StatusChip row={row} /></span>
        {last && last.kind !== 'tracks' && (
          <a href={downloadHref(last.id)} aria-label={`Download the last export of ${row.name}${last.outdated ? ' (made from an earlier version)' : ''}`} title="Download last export" className={ICON}><Download size={16} aria-hidden /></a>
        )}
        <RowMenu row={row} busy={busy} onRename={() => setMode('rename')} onAgain={() => run(actions.exportAgain)} onCopy={() => run(actions.duplicate)} onDelete={() => setMode('delete')} />
      </div>
    </li>
  );
}
