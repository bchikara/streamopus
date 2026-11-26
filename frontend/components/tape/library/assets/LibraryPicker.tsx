'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { Library, Upload, X } from 'lucide-react';
import { ACCEPT_ANY } from '@/lib/assets/api';
import { DEFAULT_QUERY, filterAssets, pickable, type Asset, type AssetKind, type AssetQuery } from '@/lib/assets/library';
import { BTN_PRIMARY, BTN_SECONDARY, FOCUS } from '../../ui';
import { CardsSkeleton } from '../../states/Skeleton';
import { AssetGrid } from './AssetGrid';
import { AssetToolbar } from './AssetToolbar';
import { useAssets } from './useAssets';

/**
 * "From your library" inside a picker (scene image, video and sound layers, brand logo, edit background,
 * audiogram picture, the editor's sounds and media bin). Canva's pattern: the same Uploads grid inside every
 * editor, so a file uploaded once is one click away everywhere. A file uploaded here lands in the library
 * and is picked at once. `onPick` turns the library file into what the caller stores (a scene address, an
 * editor sound, a bin item) and answers a reason when it cannot.
 */

export function LibraryPicker({ open, want, onClose, onPick, title = 'Your library' }: {
  open: boolean; want: AssetKind | 'any'; onClose: () => void; onPick: (a: Asset) => Promise<string | null>; title?: string;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { const d = ref.current; if (!d) return; if (open && !d.open) d.showModal(); if (!open && d.open) d.close(); }, [open]);
  return (
    <dialog ref={ref} onClose={onClose} onCancel={onClose} aria-label={title} data-testid="library-picker"
      className="m-auto w-[min(960px,calc(100vw-32px))] rounded-[20px] border-2 border-black bg-white p-0 text-black shadow-[0_6px_0_0_#000] backdrop:bg-black/30">
      {open && <PickerBody want={want} onClose={onClose} onPick={onPick} title={title} />}
    </dialog>
  );
}

function PickerBody({ want, onClose, onPick, title }: { want: AssetKind | 'any'; onClose: () => void; onPick: (a: Asset) => Promise<string | null>; title: string }) {
  const state = useAssets();
  const [query, setQuery] = useState<AssetQuery>({ ...DEFAULT_QUERY, kind: want === 'any' ? 'all' : want });
  const [view, setView] = useState<'grid' | 'list'>('grid');
  const [chosen, setChosen] = useState<Asset | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const shown = useMemo(() => filterAssets(pickable(state.assets ?? [], want), query, state.folders), [state.assets, state.folders, query, want]);
  const pick = async (a: Asset) => {
    setBusy(true);
    setNote(null);
    const problem = await onPick(a);
    setBusy(false);
    if (problem) setNote(problem); else onClose();
  };
  const send = async (files: FileList | null) => {
    const r = await state.upload(Array.from(files ?? []), null);
    if (r.message) setNote(r.message);
    const fit = r.added.find((a) => want === 'any' || a.kind === want);
    if (fit) await pick(fit);
    else if (r.added.length) setNote('That file is in your library, but it is not the kind this needs.');
  };
  return (
    <>
      <div className="flex items-center gap-3 border-b border-[#E3E5E8] px-5 py-4">
        <Library size={18} aria-hidden />
        <div className="min-w-0 flex-1"><h2 className="text-[18px] font-semibold">{title}</h2><p className="text-[13px] text-[#6B6F76]">Files you uploaded anywhere in Cue. Pick one to use it here.</p></div>
        <button type="button" onClick={() => input.current?.click()} className={`${BTN_SECONDARY} !py-1.5 !text-[13px]`}><Upload size={14} aria-hidden /> Upload new</button>
        <input ref={input} type="file" accept={ACCEPT_ANY} hidden data-testid="picker-file-input" onChange={(e) => { void send(e.target.files); e.target.value = ''; }} />
        <button type="button" onClick={onClose} aria-label="Close" className={`grid h-9 w-9 place-items-center rounded-full hover:bg-[#F1F2F4] ${FOCUS}`}><X size={18} /></button>
      </div>
      <div className="max-h-[64vh] space-y-3 overflow-y-auto p-5">
        <AssetToolbar query={query} set={(p) => setQuery((q) => ({ ...q, ...p }))} view={view} setView={setView} lockKind={want !== 'any'} />
        {note && <p role="status" className="text-[13px] text-[#4A4E55]">{note}</p>}
        {state.assets === null ? (state.failed ? <p className="text-[14px] text-[#4A4E55]">Could not load your library. <button type="button" className={`underline ${FOCUS}`} onClick={() => void state.reload()}>Try again</button></p> : <CardsSkeleton label="Loading your library" count={4} />)
          : shown.length === 0 ? <p className="py-6 text-center text-[14px] text-[#4A4E55]">{query.text ? 'Nothing matches that.' : 'Nothing of this kind yet. Upload one and it is kept here for next time.'}</p>
            : <AssetGrid assets={shown} view={view} selectedId={chosen?.id ?? null} onSelect={setChosen} label="Library files" />}
      </div>
      <div className="flex items-center justify-end gap-2 border-t border-[#E3E5E8] px-5 py-3">
        <button type="button" onClick={onClose} className={BTN_SECONDARY}>Cancel</button>
        <button type="button" disabled={!chosen || busy} onClick={() => chosen && void pick(chosen)} className={BTN_PRIMARY} data-testid="picker-use">{busy ? 'Adding…' : 'Use this file'}</button>
      </div>
    </>
  );
}
