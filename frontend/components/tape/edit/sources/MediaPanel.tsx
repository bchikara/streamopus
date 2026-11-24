'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, AudioLines, Film, ImageIcon, Loader2, Plus, Replace, Search, Upload } from 'lucide-react';
import { API_BASE_URL } from '@/lib/api-config';
import { loadBin, uploadImage, type BinItem } from '@/lib/edit/api';
import { timecode } from '@/lib/edit/timeline';
import { clipSource } from '@/lib/edit/sources';
import { logger } from '@/lib/logger';
import { addFileToShow, looksLikeMedia, MAX_GB, MEDIA_ACCEPT } from '@/lib/upload/addFiles';
import { BTN_SECONDARY, CHIP, FOCUS, INPUT, LIST_CARD } from '@/components/tape/ui';
import { LinesSkeleton } from '@/components/tape/states/Skeleton';
import type { Editor } from '../editor';
import { addFromBin, BIN_DRAG, replaceFromBin } from './ops';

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
 */

/**
 * Pictures (JPG, PNG, WebP, HEIC) go to the editor's own route (backend POST /api/edits/:id/images) and land
 * as 5 s image clips (Clipchamp's and Premiere's still default; lib/edit/images.ts); everything else to the show's uploads.
 */
const IMAGE_EXT = /\.(jpe?g|png|webp|heic|heif|avif)$/i;
const isImage = (f: File) => f.type.startsWith('image/') || IMAGE_EXT.test(f.name);
const ACCEPT = `${MEDIA_ACCEPT},image/jpeg,image/png,image/webp,image/heic,image/heif,.heic,.heif`;
const POLL_MS = 4000;
const ROW_BTN = `inline-flex items-center gap-1 rounded-full border-[1.5px] border-black bg-white px-2.5 py-1 text-[12px] font-medium hover:bg-[#F6F7F8] disabled:opacity-40 ${FOCUS}`;

interface Upload { key: string; name: string; progress: number; state: 'sending' | 'failed'; error?: string }

function useBin(editId: string) {
  const [items, setItems] = useState<BinItem[] | null>(null);
  const [showId, setShowId] = useState('');
  const [failed, setFailed] = useState(false);
  const refresh = useCallback(async () => {
    const r = await loadBin(editId);
    if (!r) { setFailed(true); return; }
    setFailed(false); setShowId(r.showId); setItems(r.items);
  }, [editId]);
  useEffect(() => { void refresh(); }, [refresh]);
  // While something is being prepared, ask again now and then (Descript's Activity panel updates by itself).
  const waiting = items?.some((i) => i.state === 'preparing') ?? false;
  useEffect(() => {
    if (!waiting) return;
    const id = window.setInterval(() => { if (!document.hidden) void refresh(); }, POLL_MS);
    return () => window.clearInterval(id);
  }, [waiting, refresh]);
  return { items, showId, failed, refresh };
}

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

function Row({ editor, item, used }: { editor: Editor; item: BinItem; used: boolean }) {
  const ready = item.state === 'editable' && !item.own;
  const clip = editor.selection?.kind === 'clip';
  const [busy, setBusy] = useState(false);
  const act = (fn: () => Promise<boolean>) => { setBusy(true); void fn().finally(() => setBusy(false)); };
  return (
    <li data-testid="bin-item" data-state={item.state} draggable={ready}
      onDragStart={(e) => { e.dataTransfer.setData(BIN_DRAG, JSON.stringify({ id: item.id, name: item.name })); e.dataTransfer.setData('text/plain', item.name); e.dataTransfer.effectAllowed = 'copy'; }}
      className={`px-3 py-2.5 ${ready ? 'cursor-grab active:cursor-grabbing' : ''}`}>
      <div className="flex items-center gap-2.5">
        <Thumb item={item} />
        <div className="min-w-0 flex-1">
          <p className="truncate text-[13px] font-medium" title={item.name}>{item.name}</p>
          <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[12px] text-[#6B6F76]">
            <StateLine item={item} />
            {item.own ? <span className={CHIP}>This edit&rsquo;s take</span> : used && <span className={CHIP}>In this edit</span>}
          </div>
        </div>
      </div>
      {ready && (
        <div className="mt-2 flex flex-wrap gap-1.5 pl-[74px]">
          <button type="button" disabled={busy} onClick={() => act(() => addFromBin(editor, item, 'playhead'))} className={ROW_BTN} aria-label={`Add ${item.name} at the playhead`} title="Insert at the playhead; what follows moves on"><Plus size={12} aria-hidden /> At playhead</button>
          <button type="button" disabled={busy} onClick={() => act(() => addFromBin(editor, item, 'end'))} className={ROW_BTN} aria-label={`Add ${item.name} to the end`}>To the end</button>
          {clip && <button type="button" disabled={busy} onClick={() => act(() => replaceFromBin(editor, item))} className={ROW_BTN} aria-label={`Replace the selected clip with ${item.name}`}><Replace size={12} aria-hidden /> Replace clip</button>}
        </div>
      )}
    </li>
  );
}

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

export function MediaPanel({ editor }: { editor: Editor }) {
  const { items, showId, failed, refresh } = useBin(editor.editId);
  const [query, setQuery] = useState('');
  const input = useRef<HTMLInputElement>(null);
  const uploads = useUploads(showId, editor.editId, () => { void refresh(); });
  const doc = editor.store.doc;
  const used = useMemo(() => new Set(doc.clips.map((c) => clipSource(doc, c)).filter((x): x is string => Boolean(x))), [doc]);
  const shown = (items ?? []).filter((i) => !query.trim() || i.name.toLowerCase().includes(query.trim().toLowerCase()));

  return (
    <div className="space-y-3 p-3" data-testid="media-panel">
      <div className="flex items-center gap-2">
        <p className="min-w-0 flex-1 text-[13px] leading-snug text-[#4A4E55]">Takes, files and pictures of this show. Add one at the playhead, at the end, or drag it onto the timeline.</p>
        <button type="button" onClick={() => input.current?.click()} disabled={!showId} className={`${BTN_SECONDARY} shrink-0 !px-3 !py-1.5 !text-[13px]`}><Upload size={14} aria-hidden /> Add files</button>
        <input ref={input} type="file" accept={ACCEPT} multiple hidden data-testid="bin-file-input" onChange={(e) => { void uploads.send(e.target.files); e.target.value = ''; }} />
      </div>
      {uploads.note && <p role="alert" className="text-[13px] text-[#C42A14]">{uploads.note}</p>}
      {(items?.length ?? 0) > 5 && (
        <label className="relative block">
          <Search size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[#6B6F76]" aria-hidden />
          <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Find a take or file" aria-label="Find a take or file" className={`${INPUT} !py-1.5 !pl-8 !text-[13px]`} />
        </label>
      )}
      {uploads.ups.length > 0 && (
        <ul aria-label="Files being added" className={LIST_CARD}>
          {uploads.ups.map((u) => (
            <li key={u.key} className="px-3 py-2.5 text-[13px]">
              <div className="flex items-center gap-2"><span className="min-w-0 flex-1 truncate font-medium">{u.name}</span>{u.state === 'sending' ? <Loader2 size={14} className="animate-spin" aria-label="Uploading" /> : <button type="button" className={`text-[12px] underline ${FOCUS}`} onClick={() => uploads.dismiss(u.key)}>Dismiss</button>}</div>
              {u.state === 'sending' && u.progress > 0 && <div className="mt-1.5 h-1 overflow-hidden rounded-full bg-[#E3E5E8]" role="progressbar" aria-label={`${u.name} upload`} aria-valuenow={Math.round(u.progress)} aria-valuemin={0} aria-valuemax={100}><div className="h-full bg-black" style={{ width: `${u.progress}%` }} /></div>}
              {u.state === 'failed' && <p role="alert" className="mt-1 text-[12px] text-[#C42A14]">{u.error}</p>}
            </li>
          ))}
        </ul>
      )}
      {items === null && !failed && <LinesSkeleton label="Loading the show’s media" lines={4} />}
      {failed && items === null && <div className="space-y-2"><p className="text-[13px] text-[#4A4E55]">Could not load the show&rsquo;s media.</p><button type="button" className={BTN_SECONDARY} onClick={() => void refresh()}>Try again</button></div>}
      {items && shown.length === 0 && <p className="text-[13px] text-[#4A4E55]">{query ? 'Nothing by that name.' : 'Nothing else in this show yet. Add files to use them here.'}</p>}
      {shown.length > 0 && <ul aria-label="Media in this show" className={LIST_CARD}>{shown.map((i) => <Row key={i.id} editor={editor} item={i} used={used.has(i.id)} />)}</ul>}
    </div>
  );
}
