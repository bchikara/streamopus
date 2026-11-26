'use client';

import { useState } from 'react';
import { Folder, FolderPlus } from 'lucide-react';
import { foldersAt, type AssetFolder } from '@/lib/assets/library';
import { BTN_SECONDARY, FOCUS, INPUT } from '../../ui';
import type { AssetsState } from './useAssets';

/**
 * The library's folders as a side list (Finder's sidebar and Drive's folder tree, one level deep): All files,
 * each folder with its subfolders indented under it. The open folder's own actions sit under the list
 * (rename, new subfolder, move, delete), so nothing hides in a hover menu. Deleting a folder never deletes
 * files: they move up a level, which the confirm line says.
 */

const ROW = `flex w-full items-center gap-2 whitespace-nowrap rounded-[10px] px-3 py-2 text-left text-[15px] ${FOCUS}`;

function FolderButton({ f, open, depth, onOpen }: { f: AssetFolder | null; open: boolean; depth: number; onOpen: () => void }) {
  return (
    <button type="button" aria-pressed={open} onClick={onOpen} data-testid="asset-folder" data-folder-name={f?.name ?? 'All files'}
      className={`${ROW} ${open ? 'bg-black font-medium text-white' : 'hover:bg-[#F5F6F7]'}`} style={{ paddingLeft: 12 + depth * 16 }}>
      {f && <Folder size={15} aria-hidden />}<span className="truncate">{f ? f.name : 'All files'}</span>
    </button>
  );
}

function FolderActions({ folder, folders, state, onGone, say }: { folder: AssetFolder; folders: AssetFolder[]; state: AssetsState; onGone: () => void; say: (m: string | null) => void }) {
  const [name, setName] = useState(folder.name);
  const [confirm, setConfirm] = useState(false);
  const hasSubs = folders.some((f) => f.parentId === folder.id);
  const parents = foldersAt(folders, null).filter((f) => f.id !== folder.id);
  const rename = () => { if (name.trim() && name.trim() !== folder.name) void state.patchFolder(folder.id, { name: name.trim() }).then(say); };
  return (
    <div className="mt-3 space-y-2 rounded-[16px] bg-[#F6F7F8] p-3 text-[13px]">
      <label className="block font-medium">Folder name
        <input value={name} onChange={(e) => setName(e.target.value)} onBlur={rename} onKeyDown={(e) => { if (e.key === 'Enter') rename(); }} aria-label="Folder name" className={`${INPUT} mt-1 !py-1.5 !text-[14px]`} />
      </label>
      {!hasSubs && (
        <label className="block font-medium">Inside
          <select value={folder.parentId ?? ''} onChange={(e) => void state.patchFolder(folder.id, { parentId: e.target.value || null }).then(say)} aria-label="Move folder into"
            className={`mt-1 w-full rounded-full border-[1.5px] border-black bg-white px-3 py-1.5 text-[14px] ${FOCUS}`}>
            <option value="">Top level</option>
            {parents.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        </label>
      )}
      {folder.parentId === null && <button type="button" className={`${BTN_SECONDARY} w-full !py-1.5 !text-[13px]`} onClick={() => void state.newFolder(folder.id).then((r) => say(typeof r === 'string' ? r : null))}><FolderPlus size={14} aria-hidden /> New subfolder</button>}
      {confirm ? (
        <div role="group" aria-label="Delete folder" className="space-y-2">
          <p>Delete &ldquo;{folder.name}&rdquo;? Its files move up a level; nothing is deleted.</p>
          <div className="flex gap-2">
            <button type="button" className={`${BTN_SECONDARY} !py-1.5 !text-[13px]`} onClick={() => void state.removeFolder(folder.id).then((m) => { say(m); if (!m) onGone(); })}>Delete folder</button>
            <button type="button" className={`text-[13px] underline ${FOCUS}`} onClick={() => setConfirm(false)}>Keep it</button>
          </div>
        </div>
      ) : <button type="button" className={`text-[13px] underline ${FOCUS}`} onClick={() => setConfirm(true)}>Delete folder</button>}
    </div>
  );
}

export function AssetFolders({ state, open, setOpen, say }: { state: AssetsState; open: string | null; setOpen: (id: string | null) => void; say: (m: string | null) => void }) {
  const folders = state.folders;
  const current = folders.find((f) => f.id === open) ?? null;
  const make = async () => { const r = await state.newFolder(null); if (typeof r === 'string') say(r); else setOpen(r.id); };
  return (
    <nav aria-label="Asset folders" className="lg:sticky lg:top-24 lg:self-start">
      <div className="mb-2 flex items-center justify-between">
        <p className="text-[13px] font-medium text-[#6B6F76]">Folders</p>
        <button type="button" onClick={() => void make()} aria-label="New folder" title="New folder" data-testid="asset-new-folder" className={`grid h-8 w-8 place-items-center rounded-full hover:bg-[#F1F2F4] ${FOCUS}`}><FolderPlus size={16} /></button>
      </div>
      <ul className="space-y-0.5">
        <li><FolderButton f={null} open={open === null} depth={0} onOpen={() => setOpen(null)} /></li>
        {foldersAt(folders, null).map((top) => (
          <li key={top.id}>
            <FolderButton f={top} open={open === top.id} depth={0} onOpen={() => setOpen(top.id)} />
            <ul>{foldersAt(folders, top.id).map((sub) => <li key={sub.id}><FolderButton f={sub} open={open === sub.id} depth={1} onOpen={() => setOpen(sub.id)} /></li>)}</ul>
          </li>
        ))}
      </ul>
      {current && <FolderActions key={current.id} folder={current} folders={folders} state={state} onGone={() => setOpen(current.parentId)} say={say} />}
    </nav>
  );
}
