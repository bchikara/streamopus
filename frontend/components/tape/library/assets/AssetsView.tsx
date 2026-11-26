'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { Upload } from 'lucide-react';
import { ACCEPT_ANY } from '@/lib/assets/api';
import { DEFAULT_QUERY, filterAssets, storageText, type AssetQuery } from '@/lib/assets/library';
import { BTN_PRIMARY, BTN_SECONDARY } from '../../ui';
import { EmptyState } from '../../states/EmptyState';
import { CardsSkeleton } from '../../states/Skeleton';
import { AssetDetail } from './AssetDetail';
import { AssetFolders } from './AssetFolders';
import { AssetGrid } from './AssetGrid';
import { AssetToolbar } from './AssetToolbar';
import { useAssets } from './useAssets';

/**
 * The Library's Assets view: every reusable file uploaded anywhere in Cue (scene pictures and videos, brand
 * logos, slides, scene and editor sounds, studio backgrounds) in one place, to find, organise and reuse.
 * Patterns: Canva's Uploads (one shared library, the same tiles inside every picker), Frame.io and Drive
 * (folders on the side, one level of nesting is enough for a creator's kit), Linear's view bar (search,
 * filters and sort in one row), WordPress's "Uploaded to" (each file says where it is used). The storage
 * line is one calm sentence; it turns red only past the plan's limit.
 */

const VIEW_KEY = 'cue:assets-view';

function StorageLine({ text, over }: { text: string; over: boolean }) {
  return <p className={`text-[13px] ${over ? 'text-[#C42A14]' : 'text-[#6B6F76]'}`} data-testid="asset-storage">{text}</p>;
}

export function AssetsView() {
  const state = useAssets();
  const [query, setQuery] = useState<AssetQuery>(DEFAULT_QUERY);
  const [view, setView] = useState<'grid' | 'list'>('grid');
  const [selected, setSelected] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => { try { if (localStorage.getItem(VIEW_KEY) === 'list') setView('list'); } catch { /* default grid */ } }, []);
  const pickView = (v: 'grid' | 'list') => { setView(v); try { localStorage.setItem(VIEW_KEY, v); } catch { /* not remembered */ } };
  const set = (p: Partial<AssetQuery>) => setQuery((q) => ({ ...q, ...p }));
  const shown = useMemo(() => filterAssets(state.assets ?? [], query, state.folders), [state.assets, state.folders, query]);
  const current = (state.assets ?? []).find((a) => a.id === selected) ?? null;
  const send = async (files: FileList | null) => {
    const list = Array.from(files ?? []);
    if (!list.length) return;
    const r = await state.upload(list, query.folderId);
    setNote(r.message);
    if (r.added[0]) setSelected(r.added[0].id);
  };
  const s = state.storage;

  return (
    <div className="mt-10 grid grid-cols-[minmax(0,1fr)] gap-8 lg:grid-cols-[220px_minmax(0,1fr)] lg:gap-12" data-testid="assets-view">
      <AssetFolders state={state} open={query.folderId} setOpen={(id) => set({ folderId: id })} say={setNote} />
      <section aria-label="Assets" className="min-w-0 space-y-4">
        <div className="flex flex-wrap items-center gap-3">
          <AssetToolbar query={query} set={set} view={view} setView={pickView} />
          <button type="button" onClick={() => input.current?.click()} className={BTN_PRIMARY} data-testid="asset-upload"><Upload size={16} aria-hidden /> Upload</button>
          <input ref={input} type="file" accept={ACCEPT_ANY} multiple hidden data-testid="asset-file-input" onChange={(e) => { void send(e.target.files); e.target.value = ''; }} />
        </div>
        {s && <StorageLine text={storageText(s)} over={s.accountBytes > s.limitBytes} />}
        {state.uploading > 0 && <p role="status" className="text-[13px] text-[#4A4E55]">Uploading {state.uploading} file{state.uploading === 1 ? '' : 's'}.</p>}
        {note && <p role="status" className="text-[13px] text-[#4A4E55]" data-testid="asset-note">{note}</p>}
        <div className={`grid gap-6 ${current ? 'xl:grid-cols-[minmax(0,1fr)_320px]' : ''}`}>
          <div className="min-w-0">
            {state.failed && state.assets === null ? (
              <EmptyState title="Could not load your library." body="Check the connection and try again." action={<button type="button" className={BTN_SECONDARY} onClick={() => void state.reload()}>Try again</button>} />
            ) : state.assets === null ? <CardsSkeleton label="Loading your assets" count={6} />
              : state.assets.length === 0 ? (
                <EmptyState title="No files yet." body="Pictures, logos, videos and sounds you upload anywhere in Cue land here, ready to reuse." action={<button type="button" className={BTN_PRIMARY} onClick={() => input.current?.click()}>Upload a file</button>} />
              ) : shown.length === 0 ? (
                <EmptyState title={query.folderId && !query.text ? 'This folder is empty.' : 'Nothing matches that.'} body={query.folderId && !query.text ? 'Upload here, or move files in from their details.' : 'Try another word, or clear the filters.'} />
              ) : <AssetGrid assets={shown} view={view} selectedId={selected} onSelect={(a) => setSelected(a.id === selected ? null : a.id)} label="Your assets" />}
          </div>
          {current && <AssetDetail key={current.id} asset={current} state={state} onClose={() => setSelected(null)} say={setNote} />}
        </div>
      </section>
    </div>
  );
}
