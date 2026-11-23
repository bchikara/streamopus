'use client';

import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, Loader2, Upload, X } from 'lucide-react';
import { api } from '@/lib/api';
import { apiOrigin } from '@/lib/api-config';
import { logger } from '@/lib/logger';
import { ChunkUploader } from '@/lib/upload/ChunkUploader';
import { tapeFontVars } from '../fonts';
import { BTN_PRIMARY, BTN_SECONDARY, DIALOG, FOCUS, INPUT, SEGMENT, SEGMENTED } from '../ui';
import { VoiceoverMaker } from './VoiceoverMaker';
import type { LibraryShow } from './data';

/**
 * Bring recordings made elsewhere into a show (Riverside's "Upload files" in a
 * project, Frame.io's drop zone with a bar per file). Pick or drop video and
 * audio, choose the show or name a new one, and each file shows its own
 * progress. Large files go up in resumable parts (lib/upload/ChunkUploader),
 * small ones in one request. Moved here from the old show page.
 */

const DIRECT_LIMIT = 10 * 1024 * 1024;
/** The server's ceiling for one added file (backend UPLOAD_MAX_GB, default 10); it refuses larger ones too. */
const MAX_GB = 10;
const NEW = '__new__';
const MEDIA_EXT = /\.(mp4|mov|m4v|webm|mkv|avi|mts|m2ts|3gp|mp3|wav|m4a|aac|ogg|oga|opus|flac|aif|aiff|caf|wma|wmv)$/i;

/**
 * Worth sending: the browser says audio or video, or it gave no type (or a
 * generic one) for a file named like media or with no extension at all. The
 * server reads the content and refuses anything that is not a recording.
 */
function looksLikeMedia(f: File): boolean {
  if (f.type.startsWith('video/') || f.type.startsWith('audio/')) return true;
  if (f.type && f.type !== 'application/octet-stream') return false;
  return MEDIA_EXT.test(f.name) || !f.name.includes('.');
}

interface Item { file: File; progress: number; state: 'waiting' | 'uploading' | 'done' | 'failed'; error?: string }

function size(bytes: number): string {
  if (bytes >= 1e9) return `${(bytes / 1e9).toFixed(1)} GB`;
  if (bytes >= 1e6) return `${Math.round(bytes / 1e6)} MB`;
  return `${Math.max(1, Math.round(bytes / 1e3))} KB`;
}

async function sendSmall(file: File, projectId: string): Promise<void> {
  const form = new FormData();
  form.append('file', file);
  form.append('projectId', projectId);
  form.append('name', file.name);
  const token = localStorage.getItem('token');
  const r = await fetch(`${apiOrigin()}/api/upload`, { method: 'POST', credentials: 'include', headers: token ? { Authorization: `Bearer ${token}` } : {}, body: form });
  if (!r.ok) throw new Error(((await r.json().catch(() => ({}))) as { message?: string }).message || 'Upload failed');
}

function sendLarge(file: File, projectId: string, onProgress: (p: number) => void): Promise<void> {
  return new Promise((resolve, reject) => {
    const up = new ChunkUploader({
      file, projectId,
      onProgress: (p) => onProgress(p.progress),
      onComplete: () => resolve(),
      onError: (e) => reject(e),
      // A half-finished upload of the same file picks up where it stopped.
      onResumePrompt: (_saved, resume) => resume(),
    });
    void up.start().catch(reject);
  });
}

export function AddRecordings({ shows, defaultShow, onClose, onDone }: { shows: LibraryShow[]; defaultShow: string | null; onClose: () => void; onDone: () => void }) {
  const [show, setShow] = useState(defaultShow ?? shows[0]?.id ?? NEW);
  const [newName, setNewName] = useState('');
  const [made, setMade] = useState<LibraryShow | null>(null);
  const [items, setItems] = useState<Item[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [over, setOver] = useState(false);
  const [mode, setMode] = useState<'files' | 'voice'>('files');
  const input = useRef<HTMLInputElement>(null);
  const done = items.length > 0 && items.every((i) => i.state === 'done');

  useEffect(() => {
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape' && !busy) onClose(); };
    window.addEventListener('keydown', esc);
    return () => window.removeEventListener('keydown', esc);
  }, [busy, onClose]);
  // Leaving mid-upload loses the rest: the browser asks first.
  useEffect(() => {
    if (!busy) return;
    const warn = (e: BeforeUnloadEvent) => { e.preventDefault(); };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [busy]);

  const add = (list: FileList | File[] | null) => {
    const all = Array.from(list ?? []);
    const media = all.filter(looksLikeMedia);
    const files = media.filter((f) => f.size <= MAX_GB * 1024 ** 3);
    if (media.length < all.length) setError('Only video and audio files can be added.');
    else if (files.length < media.length) setError(`Files can be up to ${MAX_GB} GB each.`);
    else setError('');
    setItems((cur) => [...cur, ...files.filter((f) => !cur.some((c) => c.file.name === f.name && c.file.size === f.size)).map((file) => ({ file, progress: 0, state: 'waiting' as const }))]);
  };
  const patch = (n: number, p: Partial<Item>) => setItems((cur) => cur.map((it, i) => (i === n ? { ...it, ...p } : it)));

  const start = async () => {
    setError('');
    let projectId = show;
    if (show === NEW) {
      if (!newName.trim()) { setError('Name the new show.'); return; }
      const r = (await api.post('/api/projects', { name: newName })) as { show?: { id: string }; message?: string };
      if (!r.show) { setError(r.message || 'Could not create the show.'); return; }
      projectId = r.show.id;
      setMade({ id: projectId, name: newName.trim(), sessions: 0 });
      setShow(projectId);
    }
    setBusy(true);
    for (let n = 0; n < items.length; n++) {
      if (items[n].state === 'done') continue;
      const { file } = items[n];
      patch(n, { state: 'uploading', progress: 0, error: undefined });
      try {
        if (file.size <= DIRECT_LIMIT) await sendSmall(file, projectId);
        else await sendLarge(file, projectId, (p) => patch(n, { progress: p }));
        patch(n, { state: 'done', progress: 100 });
      } catch (e) {
        logger.error('Library upload failed', e);
        patch(n, { state: 'failed', error: e instanceof Error ? e.message : 'Upload failed' });
      }
    }
    setBusy(false);
    onDone();
  };

  if (typeof document === 'undefined') return null;
  return createPortal(
    <div className={`${tapeFontVars} fixed inset-0 z-[90] grid place-items-center bg-black/30 p-4 font-tape text-black antialiased`} onMouseDown={(e) => { if (e.target === e.currentTarget && !busy) onClose(); }}>
      <div role="dialog" aria-modal="true" aria-label="Add recordings" className={`flex max-h-[90vh] w-full max-w-[560px] flex-col ${DIALOG}`}>
        <div className="flex items-start justify-between gap-3 px-6 pb-2 pt-5">
          <div>
            <h2 className="font-tape-display text-[28px] font-medium leading-tight">Add recordings</h2>
            <p className="mt-1 text-[15px] text-[#4A4E55]">Video or audio made somewhere else, or a voiceover from text, kept with your shows.</p>
          </div>
          <button type="button" onClick={onClose} disabled={busy} aria-label="Close" className={`grid h-9 w-9 shrink-0 place-items-center rounded-full hover:bg-[#F6F7F8] disabled:opacity-40 ${FOCUS}`}><X size={18} /></button>
        </div>

        <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-6 pb-2 pt-3">
          <label className="block text-[15px] font-semibold">Show
            <select value={show} disabled={busy} onChange={(e) => setShow(e.target.value)} className={`${INPUT} mt-1.5 font-normal`}>
              {[...shows, ...(made ? [made] : [])].map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              <option value={NEW}>New show…</option>
            </select>
          </label>
          {show === NEW && <input value={newName} onChange={(e) => setNewName(e.target.value)} disabled={busy} placeholder="Name of the new show" aria-label="Name of the new show" className={`${INPUT} -mt-2`} />}

          <div role="radiogroup" aria-label="What to add" className={`${SEGMENTED} w-fit`}>
            <button type="button" role="radio" aria-checked={mode === 'files'} onClick={() => setMode('files')} className={SEGMENT}>Files</button>
            <button type="button" role="radio" aria-checked={mode === 'voice'} onClick={() => setMode('voice')} className={SEGMENT}>Voiceover</button>
          </div>

          {mode === 'voice' ? <VoiceoverMaker disabled={busy} onReady={(f) => add([f])} /> : (
          <div onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)} onDrop={(e) => { e.preventDefault(); setOver(false); if (!busy) add(e.dataTransfer.files); }}
            className={`grid place-items-center rounded-[20px] border-2 border-dashed px-6 py-8 text-center ${over ? 'border-black bg-[#F6F7F8]' : 'border-[#C9CDD2]'}`}>
            <Upload size={22} aria-hidden />
            <p className="mt-2 text-[15px] font-medium">Drop files here</p>
            <p className="mt-1 text-[13px] text-[#6B6F76]">Video or audio, up to {MAX_GB} GB each. Large files can resume if the upload stops.</p>
            <button type="button" disabled={busy} onClick={() => input.current?.click()} className={`mt-3 ${BTN_SECONDARY}`}>Choose files</button>
            <input ref={input} type="file" accept="video/*,audio/*,.mkv,.avi,.mts,.flac,.opus,.m4a,.caf" multiple hidden onChange={(e) => { add(e.target.files); e.target.value = ''; }} />
          </div>
          )}

          {items.length > 0 && (
            <ul className="divide-y divide-[#E3E5E8] rounded-[16px] border-[1.5px] border-black" aria-label="Files">
              {items.map((it, n) => (
                <li key={`${it.file.name}-${it.file.size}`} className="px-4 py-3">
                  <div className="flex items-center gap-3">
                    <span className="min-w-0 flex-1 truncate text-[14px] font-medium">{it.file.name}</span>
                    <span className="shrink-0 text-[13px] tabular-nums text-[#6B6F76]">{size(it.file.size)}</span>
                    {it.state === 'done' && <Check size={16} aria-label="Added" />}
                    {it.state === 'uploading' && <Loader2 size={16} className="animate-spin" aria-label="Uploading" />}
                    {it.state === 'waiting' && !busy && <button type="button" onClick={() => setItems((c) => c.filter((_, i) => i !== n))} aria-label={`Remove ${it.file.name}`} className={`grid h-6 w-6 place-items-center rounded-full hover:bg-[#F6F7F8] ${FOCUS}`}><X size={14} /></button>}
                  </div>
                  {it.state === 'uploading' && it.file.size > DIRECT_LIMIT && (
                    <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-[#E3E5E8]" role="progressbar" aria-valuenow={Math.round(it.progress)} aria-valuemin={0} aria-valuemax={100} aria-label={`${it.file.name} upload`}>
                      <div className="h-full rounded-full bg-black transition-[width]" style={{ width: `${it.progress}%` }} />
                    </div>
                  )}
                  {it.state === 'failed' && <p role="alert" className="mt-1 text-[13px] text-[#C42A14]">{it.error}</p>}
                </li>
              ))}
            </ul>
          )}
          {error && <p role="alert" className="text-[14px] text-[#C42A14]">{error}</p>}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#E3E5E8] px-6 py-4">
          <p className="text-[13px] text-[#6B6F76]">{busy ? 'Keep this tab open until every file is in.' : done ? 'All in. Each file is being prepared for editing, and its transcript starts by itself.' : ' '}</p>
          {done
            ? <button type="button" onClick={onClose} className={BTN_PRIMARY}>Done</button>
            : <button type="button" onClick={() => void start()} disabled={busy || items.length === 0} className={BTN_PRIMARY}>{busy ? <Loader2 size={16} className="animate-spin" /> : <Upload size={16} />} {items.some((i) => i.state === 'failed') ? 'Try again' : `Add ${items.length || ''} ${items.length === 1 ? 'file' : 'files'}`.replace('  ', ' ')}</button>}
        </div>
      </div>
    </div>,
    document.body,
  );
}
