'use client';

import { useCallback, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, Loader2, Upload, X } from 'lucide-react';
import { api } from '@/lib/api';
import { logger } from '@/lib/logger';
import { addFileToShow, looksLikeMedia, MAX_GB, MEDIA_ACCEPT, sizeText } from '@/lib/upload/addFiles';
import { createTake, planFiles, planProblem, type PlannedFile } from '@/lib/upload/multitrack';
import { MultitrackFiles } from './MultitrackFiles';
import { MultitrackSync } from './MultitrackSync';
import { tapeFontVars } from '../fonts';
import { BTN_PRIMARY, BTN_SECONDARY, DIALOG, FOCUS, INPUT, SEGMENT, SEGMENTED } from '../ui';
import { useFocusScope } from '@/lib/a11y/useFocusScope';
import { VoiceoverMaker } from './VoiceoverMaker';
import { PhonePanel } from './PhonePanel';
import { LinkImportPanel } from './LinkImportPanel';
import type { LibraryShow } from './data';
import { rovingKeyDown } from '@/lib/a11y/roving';

/**
 * Bring recordings made elsewhere into a show (Riverside's "Upload files" in a
 * project, Frame.io's drop zone with a bar per file). Pick or drop video and
 * audio, choose the show or name a new one, and each file shows its own
 * progress. Every file goes through the tab's upload queue (lib/upload/uploadQueue):
 * two at a time, large ones in resumable parts, and the upload tray in the
 * corner (components/tape/uploadTray/UploadTray, Google Drive's upload panel)
 * keeps them going with pause / resume / cancel after this dialog is closed.
 *
 * Two or more files: "One after another" (each its own recording, as before)
 * or "Together, same moment" (Riverside's "combine into one multitrack
 * recording"): one take, a person per file, synced by sound on the server
 * (backend services/multitrack/), then shown with a nudge per file.
 */

const NEW = '__new__';

/** The take's name: the files' common start ("Episode 12 - Alice.wav", "Episode 12 - Bob.wav" -> "Episode 12"), else the first file's. */
function newTakeName(names: string[]): string {
  const bases = names.map((n) => n.replace(/\.[^.]+$/, ''));
  let common = bases[0] ?? '';
  for (const b of bases) while (common && !b.startsWith(common)) common = common.slice(0, -1);
  const tidy = common.replace(/[\s_\-.]+$/, '').trim();
  return (tidy.length >= 3 ? tidy : bases[0] || 'Recording').slice(0, 200);
}

interface Item { file: File; progress: number; state: 'waiting' | 'uploading' | 'paused' | 'done' | 'failed'; error?: string }

export function AddRecordings({ shows, defaultShow, onClose, onDone }: { shows: LibraryShow[]; defaultShow: string | null; onClose: () => void; onDone: () => void }) {
  const [show, setShow] = useState(defaultShow ?? shows[0]?.id ?? NEW);
  const [newName, setNewName] = useState('');
  const [made, setMade] = useState<LibraryShow | null>(null);
  const [items, setItems] = useState<Item[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [over, setOver] = useState(false);
  const [mode, setMode] = useState<'files' | 'phone' | 'link' | 'voice'>('files');
  const [arrange, setArrange] = useState<'after' | 'together'>('after');
  const [plan, setPlan] = useState<PlannedFile[]>([]);
  const [takeId, setTakeId] = useState('');
  const slots = useRef<string[]>([]);
  const together = arrange === 'together' && items.length >= 2;
  const input = useRef<HTMLInputElement>(null);
  const done = items.length > 0 && items.every((i) => i.state === 'done');
  /** Phone and link: the files arrive by another way, so the file list and the Add button step aside. */
  const elsewhere = mode === 'phone' || mode === 'link';

  // Closing mid-upload is fine: the upload tray carries on (and warns before the tab is left).
  const panel = useFocusScope(true, onClose);

  const add = (list: FileList | File[] | null) => {
    const all = Array.from(list ?? []);
    const media = all.filter(looksLikeMedia);
    const files = media.filter((f) => f.size <= MAX_GB * 1024 ** 3);
    if (media.length < all.length) setError('Only video and audio files can be added.');
    else if (files.length < media.length) setError(`Files can be up to ${MAX_GB} GB each.`);
    else setError('');
    const fresh = files.filter((f) => !items.some((c) => c.file.name === f.name && c.file.size === f.size));
    setItems((cur) => [...cur, ...fresh.map((file) => ({ file, progress: 0, state: 'waiting' as const }))]);
    setPlan((cur) => [...cur, ...planFiles(fresh)]);
  };
  const remove = (n: number) => { setItems((c) => c.filter((_, i) => i !== n)); setPlan((c) => c.filter((_, i) => i !== n)); };
  const patch = (n: number, p: Partial<Item>) => setItems((cur) => cur.map((it, i) => (i === n ? { ...it, ...p } : it)));

  /** The chosen show's id, making the new show first when that is the choice; null (with a reason shown) when it cannot. */
  const ensureShow = async (): Promise<string | null> => {
    if (show !== NEW) return show;
    if (!newName.trim()) { setError('Name the new show.'); return null; }
    const r = (await api.post('/api/projects', { name: newName })) as { show?: { id: string }; message?: string };
    if (!r.show) { setError(r.message || 'Could not create the show.'); return null; }
    setMade({ id: r.show.id, name: newName.trim(), sessions: 0 });
    setShow(r.show.id);
    return r.show.id;
  };
  const fileIn = useCallback(() => onDone(), [onDone]);

  const start = async () => {
    setError('');
    const projectId = await ensureShow();
    if (!projectId) return;
    if (together && !slots.current.length) {
      const problem = planProblem(plan);
      if (problem) { setError(problem); return; }
      try {
        const take = await createTake(projectId, newTakeName(items.map((i) => i.file.name)), items.map((it, n) => ({ name: it.file.name, size: it.file.size, ...plan[n] })));
        slots.current = take.slots;
        setTakeId(take.recordingId);
      } catch (e) { setError(e instanceof Error ? e.message : 'Could not start the recording.'); return; }
    }
    setBusy(true);
    const projectName = [...shows, ...(made ? [made] : [])].find((s) => s.id === projectId)?.name ?? newName.trim();
    // All at once into the queue; it sends two files at a time.
    await Promise.allSettled(items.map(async (it, n) => {
      if (it.state === 'done') return;
      patch(n, { state: 'waiting', progress: 0, error: undefined });
      try {
        await addFileToShow(it.file, projectId, (p) => patch(n, { progress: p }), {
          multitrack: slots.current[n], projectName,
          onState: (st) => patch(n, { state: st === 'uploading' ? 'uploading' : st === 'paused' || st === 'stopped' ? 'paused' : st === 'queued' ? 'waiting' : it.state }),
        });
        patch(n, { state: 'done', progress: 100 });
      } catch (e) {
        logger.error('Library upload failed', e);
        patch(n, { state: 'failed', error: e instanceof Error ? e.message : 'Upload failed' });
      }
    }));
    setBusy(false);
    onDone();
  };

  if (typeof document === 'undefined') return null;
  return createPortal(
    <div className={`${tapeFontVars} fixed inset-0 z-[90] grid place-items-center bg-black/30 p-4 font-tape text-black antialiased`} onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div ref={panel} role="dialog" aria-modal="true" aria-label="Add recordings" aria-describedby="add-rec-what" className={`flex max-h-[90vh] w-full max-w-[560px] flex-col ${DIALOG}`}>
        <div className="flex items-start justify-between gap-3 px-6 pb-2 pt-5">
          <div>
            <h2 className="font-tape-display text-[28px] font-medium leading-tight">Add recordings</h2>
            <p id="add-rec-what" className="mt-1 text-[15px] text-[#4A4E55]">Video or audio made somewhere else, or a voiceover from text, kept with your shows.</p>
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className={`grid h-9 w-9 shrink-0 place-items-center rounded-full hover:bg-[#F6F7F8] disabled:opacity-40 ${FOCUS}`}><X size={18} /></button>
        </div>

        <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-6 pb-2 pt-3">
          <label className="block text-[15px] font-semibold">Show
            <select value={show} disabled={busy} onChange={(e) => setShow(e.target.value)} className={`${INPUT} mt-1.5 font-normal`}>
              {[...shows, ...(made ? [made] : [])].map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              <option value={NEW}>New show…</option>
            </select>
          </label>
          {show === NEW && <input value={newName} onChange={(e) => setNewName(e.target.value)} disabled={busy} placeholder="Name of the new show" aria-label="Name of the new show" className={`${INPUT} -mt-2`} />}

          <div role="radiogroup" onKeyDown={(e) => rovingKeyDown(e, '[role="radio"]', { activate: true, orientation: 'both' })} aria-label="What to add" className={`${SEGMENTED} w-fit flex-wrap`}>
            <button type="button" role="radio" aria-checked={mode === 'files'} onClick={() => setMode('files')} className={SEGMENT}>Files</button>
            <button type="button" role="radio" aria-checked={mode === 'phone'} onClick={() => setMode('phone')} className={SEGMENT}>From your phone</button>
            <button type="button" role="radio" aria-checked={mode === 'link'} onClick={() => setMode('link')} className={SEGMENT}>Cloud or link</button>
            <button type="button" role="radio" aria-checked={mode === 'voice'} onClick={() => setMode('voice')} className={SEGMENT}>Voiceover</button>
          </div>

          {mode === 'phone' && <PhonePanel projectId={show === NEW ? null : show} ensureShow={ensureShow} onFileIn={fileIn} />}
          {mode === 'link' && <LinkImportPanel ensureShow={ensureShow} onFileIn={fileIn} />}
          {mode === 'voice' && <VoiceoverMaker disabled={busy} onReady={(f) => add([f])} />}
          {mode === 'files' && (
          <div onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)} onDrop={(e) => { e.preventDefault(); setOver(false); if (!busy) add(e.dataTransfer.files); }}
            className={`grid place-items-center rounded-[20px] border-2 border-dashed px-6 py-8 text-center ${over ? 'border-black bg-[#F6F7F8]' : 'border-[#C9CDD2]'}`}>
            <Upload size={22} aria-hidden />
            <p className="mt-2 text-[15px] font-medium">Drop files here</p>
            <p className="mt-1 text-[13px] text-[#6B6F76]">Video or audio, up to {MAX_GB} GB each. Large files can resume if the upload stops.</p>
            <button type="button" disabled={busy} onClick={() => input.current?.click()} className={`mt-3 ${BTN_SECONDARY}`}>Choose files</button>
            <input ref={input} type="file" accept={MEDIA_ACCEPT} multiple hidden onChange={(e) => { add(e.target.files); e.target.value = ''; }} />
          </div>
          )}

          {items.length >= 2 && mode === 'files' && (
            <div role="radiogroup" onKeyDown={(e) => rovingKeyDown(e, '[role="radio"]', { activate: true, orientation: 'both' })} aria-label="How these files go together" className={`${SEGMENTED} w-fit flex-wrap`}>
              <button type="button" role="radio" aria-checked={arrange === 'after'} disabled={busy || Boolean(takeId)} onClick={() => setArrange('after')} className={SEGMENT}>One after another</button>
              <button type="button" role="radio" aria-checked={arrange === 'together'} disabled={busy || Boolean(takeId)} onClick={() => setArrange('together')} className={SEGMENT}>Together, same moment</button>
            </div>
          )}
          {together && !done && <MultitrackFiles names={items.map((i) => i.file.name)} plan={plan} disabled={busy || Boolean(takeId)} onChange={(n, p) => setPlan((c) => c.map((x, i) => (i === n ? { ...x, ...p } : x)))} />}
          {together && done && takeId && <MultitrackSync recordingId={takeId} />}

          {items.length > 0 && !elsewhere && (
            <ul className="divide-y divide-[#E3E5E8] rounded-[16px] border-[1.5px] border-black" aria-label="Files">
              {items.map((it, n) => (
                <li key={`${it.file.name}-${it.file.size}`} className="px-4 py-3">
                  <div className="flex items-center gap-3">
                    <span className="min-w-0 flex-1 truncate text-[14px] font-medium">{it.file.name}</span>
                    <span className="shrink-0 text-[13px] tabular-nums text-[#6B6F76]">{sizeText(it.file.size)}</span>
                    {it.state === 'done' && <Check size={16} aria-label="Added" />}
                    {it.state === 'uploading' && <Loader2 size={16} className="animate-spin" aria-label="Uploading" />}
                    {it.state === 'waiting' && !busy && !takeId && <button type="button" onClick={() => remove(n)} aria-label={`Remove ${it.file.name}`} className={`grid h-6 w-6 place-items-center rounded-full hover:bg-[#F6F7F8] ${FOCUS}`}><X size={14} /></button>}
                    {it.state === 'paused' && <span className="shrink-0 text-[13px] text-[#6B6F76]">Paused</span>}
                  </div>
                  {it.state === 'uploading' && (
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
          <p className="text-[13px] text-[#6B6F76]">{busy ? 'You can close this; the files carry on in the corner. Keep the tab open.' : done && together ? 'All in. They are synced into one recording; you can close this, it carries on.' : done ? 'All in. Each file is being prepared for editing, and its transcript starts by itself.' : elsewhere ? 'Each file is prepared for editing and transcribed by itself once it is in.' : ' '}</p>
          {done || elsewhere
            ? <button type="button" onClick={onClose} className={BTN_PRIMARY}>Done</button>
            : <button type="button" onClick={() => void start()} disabled={busy || items.length === 0} className={BTN_PRIMARY}>{busy ? <Loader2 size={16} className="animate-spin" /> : <Upload size={16} />} {items.some((i) => i.state === 'failed') ? 'Try again' : together ? `Add as one recording` : `Add ${items.length || ''} ${items.length === 1 ? 'file' : 'files'}`.replace('  ', ' ')}</button>}
        </div>
      </div>
    </div>,
    document.body,
  );
}
