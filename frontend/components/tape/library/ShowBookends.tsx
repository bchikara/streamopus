'use client';

import { useEffect, useRef, useState } from 'react';
import { Loader2, Play, Upload } from 'lucide-react';
import { BTN_SECONDARY, INPUT, LIST_CARD } from '../ui';
import { loadLibrary, uploadToLibrary, type LibraryData } from '@/lib/assets/api';
import { CROSSFADE_MAX, DUCK_DEPTHS, fileLine, loadBookends, previewBookends, saveBookends, type ShowBookends as Saved } from '@/lib/bookends/api';
import type { LibraryItem } from './data';

/**
 * The show's intro and outro, in the Library under the show (tracker pod-intro-outro). Riverside's
 * brand kit and Descript's templates keep them per show and use them on every export; Auphonic's
 * intro/outro crossfades them, ducks the music under the first words and levels the episode after
 * joining. So: set once here (from the asset library, or a new upload), used by default on whole
 * audio and video exports and podcast episodes, changeable per export or episode, with a Preview
 * on one of the show's takes so the join can be heard before anything is rendered.
 */

const LABEL = 'text-[13px] font-semibold';
const HINT = 'text-[13px] leading-snug text-[#4A4E55]';
const ACCEPT = 'audio/mpeg,audio/wav,audio/x-wav,audio/mp4,audio/x-m4a,audio/aac,video/mp4,video/quicktime,video/webm,.mp3,.wav,.m4a,.aac,.mov';

function Slot({ which, saved, files, busy, onPick, onUpload }: {
  which: 'intro' | 'outro'; saved: Saved; files: LibraryData['assets']; busy: boolean;
  onPick: (id: string | null) => void; onUpload: (file: File) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const current = saved[which];
  const label = which === 'intro' ? 'Intro' : 'Outro';
  return (
    <li className="space-y-1.5 px-3 py-3">
      <label htmlFor={`bookend-${which}`} className={LABEL}>{label}</label>
      <div className="flex gap-2">
        <select id={`bookend-${which}`} data-testid={`bookend-${which}`} value={current?.assetId ?? ''} disabled={busy} onChange={(e) => onPick(e.target.value || null)} className={`${INPUT} min-w-0 flex-1`}>
          <option value="">None</option>
          {current && !files.some((f) => f.id === current.assetId) && <option value={current.assetId}>{current.name}</option>}
          {files.map((f) => <option key={f.id} value={f.id}>{f.name}{f.kind === 'video' ? ' (video)' : ''}</option>)}
        </select>
        <button type="button" disabled={busy} onClick={() => input.current?.click()} aria-label={`Upload an ${which}`} className={BTN_SECONDARY}><Upload size={15} aria-hidden /></button>
        <input ref={input} type="file" accept={ACCEPT} hidden onChange={(e) => { const f = e.currentTarget.files?.[0]; e.currentTarget.value = ''; if (f) onUpload(f); }} />
      </div>
      <p className={HINT}>{current ? fileLine(current) : which === 'intro' ? 'Up to 90 seconds of music, a sting or a spoken open.' : 'Up to 2 minutes.'}</p>
    </li>
  );
}

function Preview({ showId, items }: { showId: string; items: LibraryItem[] }) {
  const takes = items.flatMap((i) => i.takes.filter((t) => t.duration > 0).map((t) => ({ id: t.id, name: `${i.name}${i.takes.length > 1 ? ` · ${t.name}` : ''}` })));
  const [take, setTake] = useState(takes[0]?.id ?? '');
  const [busy, setBusy] = useState(false);
  const [src, setSrc] = useState<string | null>(null);
  const [error, setError] = useState('');
  useEffect(() => () => { if (src) URL.revokeObjectURL(src); }, [src]);
  if (takes.length === 0) return <p className={HINT}>Record or add a take to this show to hear a preview.</p>;
  const go = async () => {
    setBusy(true); setError('');
    const r = await previewBookends(showId, { kind: 'take', id: take || takes[0].id });
    setBusy(false);
    if (r.ok) setSrc(r.value); else setError(r.message);
  };
  return (
    <div className="space-y-2">
      <div className="flex gap-2">
        <select aria-label="Preview with" value={take} onChange={(e) => setTake(e.target.value)} className={`${INPUT} min-w-0 flex-1`}>
          {takes.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
        </select>
        <button type="button" onClick={() => void go()} disabled={busy} data-testid="bookend-preview" className={BTN_SECONDARY}>
          {busy ? <Loader2 size={15} className="animate-spin" aria-hidden /> : <Play size={15} aria-hidden />} Preview
        </button>
      </div>
      <p className={HINT}>The intro into the first 15 seconds, then the last 15 seconds into the outro, levelled like an episode.</p>
      {src && <audio controls src={src} autoPlay className="w-full" data-testid="bookend-preview-audio" />}
      {error && <p role="alert" className="text-[13px] text-[#C42A14]">{error}</p>}
    </div>
  );
}

export function ShowBookends({ showId, showName, items }: { showId: string; showName: string; items: LibraryItem[] }) {
  const [saved, setSaved] = useState<Saved | null>(null);
  const [files, setFiles] = useState<LibraryData['assets']>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [open, setOpen] = useState(false);
  useEffect(() => {
    let live = true;
    void loadBookends(showId).then((r) => { if (live) { if (r.ok) setSaved(r.value); else setError(r.message); } });
    return () => { live = false; };
  }, [showId]);
  useEffect(() => {
    if (!open) return;
    void loadLibrary().then((r) => { if ('assets' in r) setFiles(r.assets.filter((a) => a.kind === 'sound' || a.kind === 'video')); });
  }, [open]);
  const save = async (patch: Parameters<typeof saveBookends>[1]) => {
    setBusy(true); setError('');
    const r = await saveBookends(showId, patch);
    setBusy(false);
    if (r.ok) setSaved(r.value); else setError(r.message);
  };
  const upload = async (which: 'intro' | 'outro', file: File) => {
    setBusy(true); setError('');
    const r = await uploadToLibrary(file, null);
    if (!r.ok) { setBusy(false); setError(r.message); return; }
    setFiles((cur) => [r.value, ...cur]);
    await save({ [which]: r.value.id });
  };
  if (!saved) return error ? <p className={HINT}>{error}</p> : null;
  const summary = saved.intro || saved.outro ? [saved.intro ? `Intro: ${saved.intro.name}` : '', saved.outro ? `Outro: ${saved.outro.name}` : ''].filter(Boolean).join(' · ') : 'None yet';
  return (
    <section aria-label={`${showName} intro and outro`} data-testid="show-bookends" className="mb-6 rounded-[20px] border-[1.5px] border-black bg-white">
      <button type="button" aria-expanded={open} onClick={() => setOpen((o) => !o)} className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left">
        <span><span className="block text-[15px] font-semibold">Intro and outro</span><span className={HINT}>{summary}</span></span>
        <span className="text-[13px] font-medium underline">{open ? 'Done' : saved.intro || saved.outro ? 'Change' : 'Set up'}</span>
      </button>
      {open && (
        <div className="space-y-4 border-t border-[#E3E5E8] px-4 pb-4 pt-3">
          <p className={HINT}>Added to whole audio and video exports and podcast episodes of {showName}. Each export or episode can use other files or none. Videos only take a video intro or outro.</p>
          <ul className={LIST_CARD}>
            {(['intro', 'outro'] as const).map((w) => <Slot key={w} which={w} saved={saved} files={files} busy={busy} onPick={(id) => void save({ [w]: id })} onUpload={(f) => void upload(w, f)} />)}
          </ul>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="space-y-1"><span className={LABEL}>Crossfade: {saved.crossfadeSec} s</span>
              <input type="range" min={0} max={CROSSFADE_MAX} step={0.5} value={saved.crossfadeSec} disabled={busy} onChange={(e) => setSaved({ ...saved, crossfadeSec: Number(e.currentTarget.value) })} onPointerUp={(e) => void save({ crossfadeSec: Number(e.currentTarget.value) })} onKeyUp={(e) => void save({ crossfadeSec: Number(e.currentTarget.value) })} className="w-full accent-black" />
            </label>
            <label className="space-y-1"><span className={LABEL}>Music under speech</span>
              <select value={saved.duckDb} disabled={busy} onChange={(e) => void save({ duckDb: Number(e.currentTarget.value) })} className={INPUT}>
                {DUCK_DEPTHS.map((d) => <option key={d} value={d}>{d} dB quieter</option>)}
              </select>
            </label>
          </div>
          {busy && <p className={HINT}>Saving and checking the file.</p>}
          {error && <p role="alert" className="text-[13px] font-medium text-[#C42A14]">{error}</p>}
          {(saved.intro || saved.outro) && <Preview showId={showId} items={items.filter((i) => i.showId === showId)} />}
        </div>
      )}
    </section>
  );
}
