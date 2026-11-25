'use client';

import { useState, type DragEvent } from 'react';
import { ChevronLeft, ChevronRight, Folder, FolderOpen, Pencil, Trash2 } from 'lucide-react';
import type { BinFolder } from '@/lib/edit/api';
import { cleanName, countText, MAX_FOLDER_NAME } from '@/lib/edit/mediaBin';
import { BTN_SECONDARY, FOCUS, INPUT } from '@/components/tape/ui';
import { BIN_DRAG } from './ops';

/**
 * The bin's folders (Premiere's bins, Descript's project folders, Finder's folder rows): a row per folder at the
 * top of the list, opened with a click, renamed in place, deleted after a one-line question that says its media
 * stays. Items are dragged onto a folder row (or onto "All media" from inside one) to move them.
 */

const ICON_BTN = `grid h-7 w-7 place-items-center rounded-full hover:bg-[#F6F7F8] ${FOCUS}`;

/** The item id of a bin drag of this show's media, or null. */
function draggedItem(e: DragEvent): string | null {
  if (!e.dataTransfer.types.includes(BIN_DRAG)) return null;
  try {
    const d = JSON.parse(e.dataTransfer.getData(BIN_DRAG)) as { id?: unknown; foreign?: unknown };
    return typeof d.id === 'string' && d.foreign !== true ? d.id : null;
  } catch {
    // Not one of ours: nothing to move.
    return null;
  }
}

/** Drop-target props: highlights while a bin item is over it, and calls `onDrop` with the item's id. */
export function useDropTarget(onDrop: (itemId: string) => void) {
  const [over, setOver] = useState(false);
  return {
    over,
    props: {
      onDragOver: (e: DragEvent<HTMLElement>) => { if (!e.dataTransfer.types.includes(BIN_DRAG)) return; e.preventDefault(); e.dataTransfer.dropEffect = 'move'; setOver(true); },
      onDragLeave: () => setOver(false),
      onDrop: (e: DragEvent<HTMLElement>) => { setOver(false); const id = draggedItem(e); if (id) { e.preventDefault(); onDrop(id); } },
    },
  };
}

interface FolderRowProps { folder: BinFolder; count: number; onOpen: () => void; onRename: (name: string) => void; onDelete: () => void; onDropItem: (itemId: string) => void; startRenaming?: boolean }

export function FolderRow({ folder, count, onOpen, onRename, onDelete, onDropItem, startRenaming = false }: FolderRowProps) {
  const [renaming, setRenaming] = useState(startRenaming);
  const [value, setValue] = useState(folder.name);
  const [asking, setAsking] = useState(false);
  const drop = useDropTarget(onDropItem);
  const save = () => { setRenaming(false); const v = cleanName(value, MAX_FOLDER_NAME); if (v && v !== folder.name) onRename(v); else setValue(folder.name); };
  return (
    <li data-testid="bin-folder" data-name={folder.name} {...drop.props} className={`px-3 py-2 ${drop.over ? 'bg-[#F4FBD0]' : ''}`}>
      <div className="flex items-center gap-2.5">
        {renaming ? (
          <>
            <Folder size={18} className="shrink-0" aria-hidden />
            <input autoFocus value={value} maxLength={MAX_FOLDER_NAME} aria-label="Folder name" data-testid="bin-folder-name-input" onChange={(e) => setValue(e.target.value)} onBlur={save}
              onKeyDown={(e) => { if (e.key === 'Enter') save(); if (e.key === 'Escape') { setValue(folder.name); setRenaming(false); } }} className={`${INPUT} !py-1 !text-[13px]`} />
          </>
        ) : (
          <button type="button" onClick={onOpen} data-testid="bin-folder-open" className={`flex min-w-0 flex-1 items-center gap-2.5 rounded-[10px] text-left ${FOCUS}`} aria-label={`Open folder ${folder.name}, ${countText(count)}`}>
            {drop.over ? <FolderOpen size={18} className="shrink-0" aria-hidden /> : <Folder size={18} className="shrink-0" aria-hidden />}
            <span className="min-w-0 flex-1"><span className="block truncate text-[13px] font-medium">{folder.name}</span><span className="block text-[12px] text-[#6B6F76]">{countText(count)}</span></span>
            <ChevronRight size={15} className="shrink-0 text-[#6B6F76]" aria-hidden />
          </button>
        )}
        {!renaming && <button type="button" className={ICON_BTN} aria-label={`Rename folder ${folder.name}`} onClick={() => setRenaming(true)}><Pencil size={13} aria-hidden /></button>}
        {!renaming && <button type="button" className={ICON_BTN} aria-label={`Delete folder ${folder.name}`} data-testid="bin-folder-delete" onClick={() => setAsking(true)}><Trash2 size={13} aria-hidden /></button>}
      </div>
      {asking && (
        <div className="mt-2 space-y-1.5 pl-7 text-[12px] leading-snug" data-testid="bin-folder-confirm">
          <p>Delete the folder {folder.name}? {count > 0 ? `Its ${countText(count).toLowerCase()} move back to the top level; nothing is deleted.` : 'It is empty.'}</p>
          <div className="flex gap-1.5">
            <button type="button" data-testid="bin-folder-delete-yes" onClick={() => { setAsking(false); onDelete(); }} className={`${BTN_SECONDARY} !px-3 !py-1 !text-[12px]`}>Delete folder</button>
            <button type="button" onClick={() => setAsking(false)} className={`${BTN_SECONDARY} !px-3 !py-1 !text-[12px]`}>Keep it</button>
          </div>
        </div>
      )}
    </li>
  );
}

/** Inside a folder: the way back to all media, which is also a drop target to move an item out of the folder. */
export function FolderCrumb({ name, onBack, onDropItem }: { name: string; onBack: () => void; onDropItem: (itemId: string) => void }) {
  const drop = useDropTarget(onDropItem);
  return (
    <div className="flex items-center gap-1.5 text-[13px]" {...drop.props}>
      <button type="button" onClick={onBack} data-testid="bin-folder-back" className={`inline-flex items-center gap-1 rounded-full px-2 py-1 font-medium hover:bg-[#F6F7F8] ${drop.over ? 'bg-[#F4FBD0]' : ''} ${FOCUS}`}><ChevronLeft size={14} aria-hidden /> All media</button>
      <span className="text-[#6B6F76]">/</span>
      <span data-testid="bin-folder-title" className="truncate font-semibold">{name}</span>
    </div>
  );
}
