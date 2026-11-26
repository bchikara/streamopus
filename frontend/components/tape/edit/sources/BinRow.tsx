'use client';

import { useEffect, useRef, useState } from 'react';
import { AlertTriangle, AudioLines, Film, FolderInput, ImageIcon, Loader2, MoreHorizontal, Pencil, Plus, Replace, Trash2 } from 'lucide-react';
import { API_BASE_URL } from '@/lib/api-config';
import type { BinFolder, BinItem } from '@/lib/edit/api';
import { cleanName, MAX_ITEM_NAME } from '@/lib/edit/mediaBin';
import { timecode } from '@/lib/edit/timeline';
import { BTN_SECONDARY, CHIP, FOCUS, INPUT, MENU, MENU_ITEM } from '@/components/tape/ui';
import { useFocusScope } from '@/lib/a11y/useFocusScope';
import { rovingKeyDown } from '@/lib/a11y/roving';
import type { Editor } from '../editor';
import { addFromBin, BIN_DRAG, replaceFromBin } from './ops';
import type { BinActions } from './useBin';

/**
 * One take or file of the media bin. Add and replace as before; an added file of this show also has a "More"
 * menu (Premiere's and Descript's right-click on a project item): rename, move to a folder, remove from the
 * show. Removing asks first on the row itself and is refused, naming the edits, while an edit plays it. A row
 * of another show only adds (it becomes a reference in this edit; nothing is copied).
 */

const ROW_BTN = `inline-flex items-center gap-1 rounded-full border-[1.5px] border-black bg-white px-2.5 py-1 text-[12px] font-medium hover:bg-[#F6F7F8] disabled:opacity-40 ${FOCUS}`;
const NOTE = 'mt-2 pl-[74px] text-[12px] leading-snug';

function StateLine({ item }: { item: BinItem }) {
  if (item.state === 'error') return <span className="flex items-center gap-1 text-[#C42A14]"><AlertTriangle size={12} aria-hidden /> {item.error || 'Could not be read'}</span>;
  if (item.still) return <span className="tabular-nums">Picture, {item.still.width} × {item.still.height}</span>;
  if (item.state === 'preparing') return <span role="status" className="flex items-center gap-1"><Loader2 size={12} className="animate-spin" aria-hidden /> Preparing for editing{item.progress ? `… ${item.progress}%` : '…'}</span>;
  return <span className="tabular-nums">{timecode(item.duration)}</span>;
}

function Thumb({ item }: { item: BinItem }) {
  const [broken, setBroken] = useState(false);
  const Icon = item.still ? ImageIcon : item.audioOnly ? AudioLines : Film;
  return (
    <span className="relative grid h-[40px] w-[64px] shrink-0 place-items-center overflow-hidden rounded-[8px] bg-[#2B2E33] text-white/80">
      {item.thumbnail && !broken
        // eslint-disable-next-line @next/next/no-img-element
        ? <img src={`${API_BASE_URL}/api/stream/thumbnail/${item.id}`} alt="" className="h-full w-full object-cover" onError={() => setBroken(true)} />
        : <Icon size={16} aria-hidden />}
    </span>
  );
}

/** The row's menu: rename and remove for added files, and move to any folder or the top level. */
function MoreMenu({ item, folders, inFolder, onRename, onRemove, onMove }: { item: BinItem; folders: BinFolder[]; inFolder: string | null; onRename: () => void; onRemove: () => void; onMove: (to: string | null) => void }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const menu = useFocusScope<HTMLDivElement>(open, () => setOpen(false), { trap: false });
  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener('mousedown', away);
    return () => document.removeEventListener('mousedown', away);
  }, [open]);
  const pick = (fn: () => void) => () => { setOpen(false); fn(); };
  const targets = [...(inFolder ? [{ id: null, name: 'Top level' }] : []), ...folders.filter((f) => f.id !== inFolder).map((f) => ({ id: f.id as string | null, name: f.name }))];
  return (
    <div ref={box} className="relative">
      <button type="button" onClick={() => setOpen((o) => !o)} aria-haspopup="menu" aria-expanded={open} aria-label={`More for ${item.name}`} data-testid="bin-item-more" className={ROW_BTN}><MoreHorizontal size={13} aria-hidden /></button>
      {open && (
        <div ref={menu} role="menu" aria-label={`Actions for `} onKeyDown={(e) => rovingKeyDown(e, '[role="menuitem"]', { orientation: 'vertical' })} className={`${MENU} absolute right-0 z-20 mt-1 w-[220px]`}>
          {item.upload && <button type="button" role="menuitem" className={MENU_ITEM} onClick={pick(onRename)}><Pencil size={14} aria-hidden /> Rename</button>}
          {targets.map((t) => <button key={t.id ?? 'top'} type="button" role="menuitem" data-testid="bin-move-target" className={MENU_ITEM} onClick={pick(() => onMove(t.id))}><FolderInput size={14} aria-hidden /> <span className="truncate">Move to {t.name}</span></button>)}
          {item.upload && <button type="button" role="menuitem" data-testid="bin-item-remove" className={MENU_ITEM} onClick={pick(onRemove)}><Trash2 size={14} aria-hidden /> Remove from show</button>}
        </div>
      )}
    </div>
  );
}

function RenameField({ name, onDone }: { name: string; onDone: (name: string | null) => void }) {
  const [value, setValue] = useState(name);
  const save = () => { const v = cleanName(value, MAX_ITEM_NAME); onDone(v && v !== name ? v : null); };
  return (
    <input autoFocus value={value} maxLength={MAX_ITEM_NAME} aria-label="File name" data-testid="bin-item-name-input" onChange={(e) => setValue(e.target.value)} onBlur={save}
      onKeyDown={(e) => { if (e.key === 'Enter') save(); if (e.key === 'Escape') onDone(null); }} className={`${INPUT} !py-1 !text-[13px]`} />
  );
}

export interface RowProps { editor: Editor; item: BinItem; used: boolean; foreign: boolean; folders: BinFolder[]; inFolder: string | null; where?: string; actions: BinActions }

export function BinRow({ editor, item, used, foreign, folders, inFolder, where, actions }: RowProps) {
  const ready = item.state === 'editable' && !item.own;
  const clip = editor.selection?.kind === 'clip';
  const [busy, setBusy] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [note, setNote] = useState('');
  const act = (fn: () => Promise<unknown>) => { setBusy(true); void fn().finally(() => setBusy(false)); };
  const rename = (name: string | null) => { setRenaming(false); if (name) act(async () => setNote((await actions.renameItem(item.id, name)) ?? '')); };
  const remove = () => act(async () => { const d = await actions.removeItem(item.id); setConfirm(false); if (!d.ok) setNote(d.message); });
  const move = (to: string | null) => act(async () => setNote((await actions.move(item.id, to)) ?? ''));
  return (
    <li data-testid="bin-item" data-state={item.state} data-name={item.name} draggable={ready || !foreign}
      onDragStart={(e) => { e.dataTransfer.setData(BIN_DRAG, JSON.stringify({ id: item.id, name: item.name, foreign })); e.dataTransfer.setData('text/plain', item.name); e.dataTransfer.effectAllowed = 'copyMove'; }}
      className={`px-3 py-2.5 ${ready || !foreign ? 'cursor-grab active:cursor-grabbing' : ''}`}>
      <div className="flex items-center gap-2.5">
        <Thumb item={item} />
        <div className="min-w-0 flex-1">
          {renaming ? <RenameField name={item.name} onDone={rename} /> : <p className="truncate text-[13px] font-medium" title={item.name}>{item.name}</p>}
          <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[12px] text-[#6B6F76]">
            <StateLine item={item} />
            {item.own ? <span className={CHIP}>This edit&rsquo;s take</span> : used && <span className={CHIP}>In this edit</span>}
            {where && <span className={CHIP}>In {where}</span>}
          </div>
        </div>
        {!foreign && (item.upload || folders.length > 0) && <MoreMenu item={item} folders={folders} inFolder={inFolder} onRename={() => { setNote(''); setRenaming(true); }} onRemove={() => { setNote(''); setConfirm(true); }} onMove={move} />}
      </div>
      {ready && (
        <div className="mt-2 flex flex-wrap gap-1.5 pl-[74px]">
          <button type="button" disabled={busy} onClick={() => act(() => addFromBin(editor, item, 'playhead'))} className={ROW_BTN} aria-label={`Add ${item.name} at the playhead`} title="Insert at the playhead; what follows moves on"><Plus size={12} aria-hidden /> At playhead</button>
          <button type="button" disabled={busy} onClick={() => act(() => addFromBin(editor, item, 'end'))} className={ROW_BTN} aria-label={`Add ${item.name} to the end`}>To the end</button>
          {clip && <button type="button" disabled={busy} onClick={() => act(() => replaceFromBin(editor, item))} className={ROW_BTN} aria-label={`Replace the selected clip with ${item.name}`}><Replace size={12} aria-hidden /> Replace clip</button>}
        </div>
      )}
      {confirm && (
        <div role="group" aria-label={`Remove ${item.name}`} data-testid="bin-remove-confirm" className={`${NOTE} space-y-1.5`}>
          <p>Remove {item.name} from the show? Its file is deleted and cannot be brought back.</p>
          <div className="flex gap-1.5">
            <button type="button" disabled={busy} data-testid="bin-remove-yes" onClick={remove} className={`${BTN_SECONDARY} !px-3 !py-1 !text-[12px] !border-[#FF3B1F] !text-[#C42A14]`}>{busy && <Loader2 size={12} className="animate-spin" aria-hidden />} Remove</button>
            <button type="button" onClick={() => setConfirm(false)} className={`${BTN_SECONDARY} !px-3 !py-1 !text-[12px]`}>Keep it</button>
          </div>
        </div>
      )}
      {note && <p role="status" data-testid="bin-item-note" className={`${NOTE} text-[#4A4E55]`}>{note}</p>}
    </li>
  );
}
