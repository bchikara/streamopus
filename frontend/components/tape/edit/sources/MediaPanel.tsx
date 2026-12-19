'use client';

import { useMemo, useRef, useState } from 'react';
import { FolderPlus, Loader2, Search, Upload } from 'lucide-react';
import { uploadImage, type BinItem } from '@/lib/edit/api';
import { binView, folderOf, SORTS, type BinSort, type BinView } from '@/lib/edit/mediaBin';
import { clipSource } from '@/lib/edit/sources';
import { logger } from '@/lib/logger';
import { addFileToShow, looksLikeMedia, MAX_GB, MEDIA_ACCEPT } from '@/lib/upload/addFiles';
import { BTN_SECONDARY, FOCUS, INPUT, LIST_CARD, SEGMENT, SEGMENTED } from '@/components/tape/ui';
import { LinesSkeleton } from '@/components/tape/states/Skeleton';
import type { Editor } from '../editor';
import { BinRow } from './BinRow';
import { FolderCrumb, FolderRow } from './BinFolders';
import { useBin, type BinActions } from './useBin';
import { assetIntoBin } from '@/lib/assets/api';
import { FromLibrary } from '@/components/tape/library/assets/FromLibrary';

/**
 * The media bin: every take and added file of the show, to put into this edit.
 *
 * Patterns borrowed: Riverside's "Your media" panel and Kapwing's Media tab
 * (uploads land in the panel and are placed on the timeline by you, never by
 * themselves); CapCut's media panel (each item has its own add button and can
 * be dragged onto the track, landing where the line shows); Clipchamp and
 * Premiere's Replace (the new media takes the selected clip's place);
 * Descript's Files and Activity panels and Frame.io (a file being processed
 * says so on its own row, with its progress, and becomes usable there the
 * moment it is ready). Nothing here blocks: a file still preparing is a calm
 * line on its row, a failed one a red line on its row only.
 *
 * Organising (2026-11-25): folders are Premiere's bins and Descript's project
 * folders (group only; deleting one never deletes media), sorted like Finder
 * (newest, oldest, name, length), with rename and remove on an added file's
 * menu. "Other shows" is Premiere's Media Browser over the owner's other
 * projects: browse another show and add from it; the edit then refers to that
 * file (nothing is copied), which the server allows for the owner's shows only.
 */

/**
 * Pictures (JPG, PNG, WebP, HEIC) go to the editor's own route (backend POST /api/edits/:id/images) and land
 * as 5 s image clips (Clipchamp's and Premiere's still default; lib/edit/images.ts); everything else to the show's uploads.
 */
const IMAGE_EXT = /\.(jpe?g|png|webp|heic|heif|avif)$/i;
const isImage = (f: File) => f.type.startsWith('image/') || IMAGE_EXT.test(f.name);
const ACCEPT = `${MEDIA_ACCEPT},image/jpeg,image/png,image/webp,image/heic,image/heif,.heic,.heif`;
const ROW_LIMIT_FOR_SEARCH = 5;

interface Upload { key: string; name: string; progress: number; state: 'sending' | 'failed'; error?: string }

/** The file picker and the rows of files on their way up. */
function useUploads(showId: string, editId: string, onDone: () => void) {
  const [ups, setUps] = useState<Upload[]>([]);
  const [note, setNote] = useState('');
  const patch = (key: string, p: Partial<Upload>) => setUps((all) => all.map((u) => (u.key === key ? { ...u, ...p } : u)));
  const send = async (list: FileList | null) => {
    const all = Array.from(list ?? []);
    const files = all.filter((f) => isImage(f) || (looksLikeMedia(f) && f.size <= MAX_GB * 1024 ** 3));
    setNote(files.length < all.length ? `Only pictures, and video and audio files up to ${MAX_GB} GB, can be added.` : '');
    if (!showId || files.length === 0) return;
    const rows = files.map((f) => ({ key: `${f.name}-${f.size}-${Date.now()}`, name: f.name, progress: 0, state: 'sending' as const }));
    setUps((cur) => [...rows, ...cur]);
    for (const [k, file] of files.entries()) {
      try {
        if (isImage(file)) {
          const r = await uploadImage(editId, file);
          if ('message' in r) throw new Error(r.message);
        } else await addFileToShow(file, showId, (p) => patch(rows[k].key, { progress: p }));
        setUps((cur) => cur.filter((u) => u.key !== rows[k].key));
        onDone();
      } catch (e) {
        logger.warn('editor: adding a file to the show failed', e);
        patch(rows[k].key, { state: 'failed', error: e instanceof Error ? e.message : 'Upload failed' });
      }
    }
  };
  return { ups, note, send, dismiss: (key: string) => setUps((cur) => cur.filter((u) => u.key !== key)) };
}

const SELECT = `rounded-full border-[1.5px] border-black bg-white px-3 py-1 text-[13px] font-medium ${FOCUS}`;

/** This show or another of the owner's shows, with the show picker when browsing others. */
function ShowSwitch({ bin }: { bin: ReturnType<typeof useBin> }) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <div role="radiogroup" aria-label="Whose media" className={`${SEGMENTED} w-fit`}>
        <button type="button" role="radio" aria-checked={!bin.otherMode} onClick={() => bin.setOtherMode(false)} className={`${SEGMENT} !px-3 !py-1 !text-[13px]`}>This show</button>
        <button type="button" role="radio" aria-checked={bin.otherMode} data-testid="bin-other-shows" onClick={() => bin.setOtherMode(true)} className={`${SEGMENT} !px-3 !py-1 !text-[13px]`}>Other shows</button>
      </div>
      {bin.otherMode && bin.shows && bin.shows.length > 0 && (
        <select aria-label="Show" data-testid="bin-show-picker" value={bin.other ?? ''} onChange={(e) => bin.setOther(e.target.value)} className={`${SELECT} max-w-[200px] truncate`}>
          {bin.shows.map((s) => <option key={s.id} value={s.id}>{s.name} ({s.count})</option>)}
        </select>
      )}
    </div>
  );
}

function Toolbar({ query, setQuery, sort, setSort, search, onNewFolder }: { query: string; setQuery: (q: string) => void; sort: BinSort; setSort: (s: BinSort) => void; search: boolean; onNewFolder: (() => void) | null }) {
  return (
    <div className="flex items-center gap-2">
      {search ? (
        <label className="relative block min-w-0 flex-1">
          <Search size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[#6B6F76]" aria-hidden />
          <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Find a take or file" aria-label="Find a take or file" className={`${INPUT} !py-1.5 !pl-8 !text-[13px]`} />
        </label>
      ) : <span className="flex-1" />}
      <select aria-label="Sort by" data-testid="bin-sort" value={sort} onChange={(e) => setSort(e.target.value as BinSort)} className={SELECT}>
        {SORTS.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
      </select>
      {onNewFolder && <button type="button" onClick={onNewFolder} data-testid="bin-new-folder" aria-label="New folder" title="New folder" className={`${BTN_SECONDARY} !px-2.5 !py-1.5`}><FolderPlus size={15} aria-hidden /></button>}
    </div>
  );
}

function UploadRows({ uploads }: { uploads: ReturnType<typeof useUploads> }) {
  if (uploads.ups.length === 0) return null;
  return (
    <ul aria-label="Files being added" className={LIST_CARD}>
      {uploads.ups.map((u) => (
        <li key={u.key} className="px-3 py-2.5 text-[13px]">
          <div className="flex items-center gap-2"><span className="min-w-0 flex-1 truncate font-medium">{u.name}</span>{u.state === 'sending' ? <Loader2 size={14} className="animate-spin" aria-label="Uploading" /> : <button type="button" className={`text-[12px] underline ${FOCUS}`} onClick={() => uploads.dismiss(u.key)}>Dismiss</button>}</div>
          {u.state === 'sending' && u.progress > 0 && <div className="mt-1.5 h-1 overflow-hidden rounded-full bg-[#E3E5E8]" role="progressbar" aria-label={`${u.name} upload`} aria-valuenow={Math.round(u.progress)} aria-valuemin={0} aria-valuemax={100}><div className="h-full bg-black" style={{ width: `${u.progress}%` }} /></div>}
          {u.state === 'failed' && <p role="alert" className="mt-1 text-[12px] text-[#C42A14]">{u.error}</p>}
        </li>
      ))}
    </ul>
  );
}

function emptyText(query: string, inFolder: boolean, foreign: boolean): string {
  if (query) return 'Nothing by that name.';
  if (inFolder) return 'This folder is empty. Drag takes and files here, or use a file’s menu to move it in.';
  return foreign ? 'Nothing in this show yet.' : 'Nothing else in this show yet. Add files to use them here.';
}

function FolderList({ view, fresh, actions, onOpen, say }: { view: BinView; fresh: string | null; actions: BinActions; onOpen: (id: string) => void; say: (m: string | null) => void }) {
  if (view.folders.length === 0) return null;
  return (
    <ul aria-label="Folders" className={LIST_CARD}>
      {view.folders.map(({ folder, count }) => (
        <FolderRow key={folder.id} folder={folder} count={count} startRenaming={fresh === folder.id} onOpen={() => onOpen(folder.id)}
          onRename={(name) => void actions.renameFolder(folder.id, name).then(say)} onDelete={() => void actions.deleteFolder(folder.id).then(say)} onDropItem={(id) => void actions.move(id, folder.id).then(say)} />
      ))}
    </ul>
  );
}

export function MediaPanel({ editor }: { editor: Editor }) {
  const bin = useBin(editor.editId);
  const { items, folders, showId, failed, refresh, foreign, actions } = bin;
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<BinSort>('newest');
  const [open, setOpen] = useState<string | null>(null);
  const [fresh, setFresh] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const input = useRef<HTMLInputElement>(null);
  const uploads = useUploads(showId, editor.editId, () => { void refresh(); });
  const doc = editor.store.doc;
  const used = useMemo(() => new Set(doc.clips.map((c) => clipSource(doc, c)).filter((x): x is string => Boolean(x))), [doc]);
  const shownFolders = foreign ? [] : folders;
  const openFolder = shownFolders.find((f) => f.id === open) ?? null;
  const view = binView(items ?? [], shownFolders, openFolder?.id ?? null, query, sort);
  const placed = folderOf(shownFolders);
  const say = (m: string | null) => setNote(m ?? '');
  const newFolder = async () => { const made = await actions.newFolder(); if (made) setFresh(made); else setNote('The folder could not be made. Try again.'); };

  return (
    <div className="space-y-3 p-3" data-testid="media-panel">
      <div className="flex items-center gap-2">
        <p className="min-w-0 flex-1 text-[13px] leading-snug text-[#4A4E55]">{foreign ? 'Takes and files of your other shows. Adding one uses it in this edit; nothing is copied.' : 'Takes, files and pictures of this show. Add one at the playhead, at the end, or drag it onto the timeline.'}</p>
        <button type="button" onClick={() => input.current?.click()} disabled={!showId || foreign} className={`${BTN_SECONDARY} shrink-0 !px-3 !py-1.5 !text-[13px]`}><Upload size={14} aria-hidden /> Add files</button>
        {!foreign && showId && <FromLibrary want="any" label="Library" className={`${BTN_SECONDARY} shrink-0 !px-3 !py-1.5 !text-[13px]`} use={async (a) => { const r = await assetIntoBin(a.id, editor.editId); if (!r.ok) return r.message; void refresh(); setNote(`${a.name} added to this show.`); return null; }} />}
        <input ref={input} type="file" accept={ACCEPT} multiple hidden data-testid="bin-file-input" onChange={(e) => { void uploads.send(e.target.files); e.target.value = ''; }} />
      </div>
      <ShowSwitch bin={bin} />
      {foreign && bin.shows?.length === 0 && <p className="text-[13px] text-[#4A4E55]">You have no other shows yet.</p>}
      {uploads.note && <p role="alert" className="text-[13px] text-[#C42A14]">{uploads.note}</p>}
      <Toolbar query={query} setQuery={setQuery} sort={sort} setSort={setSort} search={(items?.length ?? 0) > ROW_LIMIT_FOR_SEARCH || shownFolders.length > 0} onNewFolder={foreign ? null : () => void newFolder()} />
      {note && <p role="status" data-testid="bin-note" className="text-[13px] text-[#4A4E55]">{note}</p>}
      <UploadRows uploads={uploads} />
      {openFolder && !query && <FolderCrumb name={openFolder.name} onBack={() => setOpen(null)} onDropItem={(id) => void actions.move(id, null).then(say)} />}
      {items === null && !failed && <LinesSkeleton label="Loading the show’s media" lines={4} />}
      {failed && items === null && <div className="space-y-2"><p className="text-[13px] text-[#4A4E55]">Could not load the show&rsquo;s media.</p><button type="button" className={BTN_SECONDARY} onClick={() => void refresh()}>Try again</button></div>}
      <FolderList view={view} fresh={fresh} actions={actions} onOpen={(id) => { setOpen(id); setQuery(''); }} say={say} />
      {items && view.items.length === 0 && <p className="text-[13px] text-[#4A4E55]">{emptyText(query, Boolean(openFolder), foreign)}</p>}
      {view.items.length > 0 && (
        <ul aria-label={openFolder ? `Media in ${openFolder.name}` : foreign ? 'Media in the other show' : 'Media in this show'} className={LIST_CARD}>
          {view.items.map((i: BinItem) => <BinRow key={i.id} editor={editor} item={i} used={used.has(i.id)} foreign={foreign} folders={shownFolders} inFolder={placed.get(i.id) ?? null} where={view.where.get(i.id)} actions={actions} />)}
        </ul>
      )}
    </div>
  );
}
