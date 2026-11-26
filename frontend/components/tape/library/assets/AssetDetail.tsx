'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { X } from 'lucide-react';
import { assetUsage } from '@/lib/assets/api';
import { formatBytes, KIND_LABEL, moveTargets, parseTags, PLACE_LABEL, type Asset, type Usage } from '@/lib/assets/library';
import { assetUrl } from '@/lib/stage/assets';
import { BTN_SECONDARY, FOCUS, INPUT } from '../../ui';
import type { AssetsState } from './useAssets';

/**
 * One file's panel beside the grid (Finder's preview pane, WordPress's attachment details with "Uploaded
 * to"): a playable preview, its name and tags edited in place, the folder it sits in, and every place using
 * it with a link there. Delete is confirmed in the panel, never in a browser dialog (Linear and GitHub's
 * destructive confirms name the consequence): a file in use says where, and "Remove anyway" is the only
 * red control. Nothing blocks the rest of the page.
 */

function Preview({ asset }: { asset: Asset }) {
  const src = assetUrl(asset.preview);
  // eslint-disable-next-line @next/next/no-img-element -- the creator's own stored file
  if (asset.kind === 'image') return <img src={src} alt={asset.name} className="max-h-[220px] w-full rounded-[14px] bg-[#E9EBEE] object-contain" />;
  if (asset.kind === 'video') return <video src={src} controls preload="metadata" className="max-h-[220px] w-full rounded-[14px] bg-[#1B1D21]" aria-label={`${asset.name} preview`} />;
  return <audio src={src} controls preload="none" crossOrigin="use-credentials" className="w-full" aria-label={`${asset.name} preview`} />;
}

function UsageList({ usages }: { usages: Usage[] | null }) {
  if (usages === null) return <p className="text-[13px] text-[#6B6F76]">Checking where it is used.</p>;
  if (usages.length === 0) return <p className="text-[13px] text-[#6B6F76]">Not used anywhere yet.</p>;
  return (
    <ul className="space-y-1 text-[14px]" data-testid="asset-usages">
      {usages.map((u) => (
        <li key={`${u.place}-${u.id}`} className="flex items-baseline gap-2">
          <span className="w-[96px] shrink-0 text-[12px] text-[#6B6F76]">{PLACE_LABEL[u.place]}</span>
          {u.href ? <Link href={u.href} className={`min-w-0 truncate font-medium underline underline-offset-2 ${FOCUS}`}>{u.name}</Link> : <span className="min-w-0 truncate">{u.name}</span>}
        </li>
      ))}
    </ul>
  );
}

function DeleteControl({ asset, usages, state, onGone }: { asset: Asset; usages: Usage[] | null; state: AssetsState; onGone: () => void }) {
  const [step, setStep] = useState<'idle' | 'confirm' | 'busy'>('idle');
  const [places, setPlaces] = useState<Usage[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const inUse = (places ?? usages ?? []).length;
  const go = async () => {
    setStep('busy');
    const r = await state.remove(asset.id, inUse > 0);
    if (r.ok) { onGone(); return; }
    // The server found it in use after all (just added somewhere): show where and ask again.
    if (r.usages) { setPlaces(r.usages); setStep('confirm'); return; }
    setError(r.message);
    setStep('confirm');
  };
  if (step === 'idle') return <button type="button" onClick={() => setStep('confirm')} data-testid="asset-delete" className={`text-[13px] underline ${FOCUS}`}>Delete file</button>;
  return (
    <div role="group" aria-label="Delete file" className="space-y-2 rounded-[14px] bg-[#F6F7F8] p-3 text-[13px]" data-testid="asset-delete-confirm">
      <p>{inUse > 0 ? `Used in ${inUse} place${inUse === 1 ? '' : 's'}. Those places lose this file. Remove anyway?` : `Delete “${asset.name}”? It is not used anywhere.`}</p>
      {places && <UsageList usages={places} />}
      {error && <p role="alert" className="text-[#C42A14]">{error}</p>}
      <div className="flex gap-2">
        <button type="button" disabled={step === 'busy'} onClick={() => void go()} data-testid="asset-delete-yes"
          className={`rounded-full border-[1.5px] px-3 py-1.5 font-medium disabled:opacity-50 ${inUse > 0 ? 'border-[#FF3B1F] bg-[#FF3B1F] text-white' : 'border-black bg-white'} ${FOCUS}`}>
          {inUse > 0 ? 'Remove anyway' : 'Delete'}
        </button>
        <button type="button" onClick={() => { setStep('idle'); setError(null); }} className={`underline ${FOCUS}`}>Keep it</button>
      </div>
    </div>
  );
}

function Fields({ asset, state, say }: { asset: Asset; state: AssetsState; say: (m: string | null) => void }) {
  const [name, setName] = useState(asset.name);
  const [tags, setTags] = useState(asset.tags.join(', '));
  const saveName = () => { if (name.trim() && name.trim() !== asset.name) void state.patch(asset.id, { name: name.trim() }).then(say); };
  const saveTags = () => { const next = parseTags(tags); if (next.join(',') !== asset.tags.join(',')) void state.patch(asset.id, { tags: next }).then(say); };
  return (
    <>
      <label className="block text-[13px] font-medium">Name
        <input value={name} onChange={(e) => setName(e.target.value)} onBlur={saveName} onKeyDown={(e) => { if (e.key === 'Enter') saveName(); }} data-testid="asset-name" className={`${INPUT} mt-1 !py-1.5 !text-[14px]`} />
      </label>
      <label className="block text-[13px] font-medium">Tags <span className="font-normal text-[#6B6F76]">(comma between)</span>
        <input value={tags} onChange={(e) => setTags(e.target.value)} onBlur={saveTags} onKeyDown={(e) => { if (e.key === 'Enter') saveTags(); }} placeholder="logo, intro, b-roll" data-testid="asset-tags" className={`${INPUT} mt-1 !py-1.5 !text-[14px]`} />
      </label>
      <label className="block text-[13px] font-medium">Folder
        <select value={asset.folderId ?? ''} onChange={(e) => void state.patch(asset.id, { folderId: e.target.value || null }).then(say)} data-testid="asset-move"
          className={`mt-1 w-full rounded-full border-[1.5px] border-black bg-white px-3 py-1.5 text-[14px] ${FOCUS}`}>
          <option value="">No folder</option>
          {moveTargets(state.folders).map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}
        </select>
      </label>
    </>
  );
}

export function AssetDetail({ asset, state, onClose, say }: { asset: Asset; state: AssetsState; onClose: () => void; say: (m: string | null) => void }) {
  const [usages, setUsages] = useState<Usage[] | null>(null);
  useEffect(() => {
    let live = true;
    setUsages(null);
    void assetUsage(asset.id).then((u) => { if (live) setUsages(u ?? []); });
    return () => { live = false; };
  }, [asset.id, asset.usedIn]);
  return (
    <aside aria-label={`${asset.name} details`} className="space-y-4 rounded-[20px] border-[1.5px] border-black bg-white p-4" data-testid="asset-detail">
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1"><p className="truncate text-[16px] font-semibold">{asset.name}</p><p className="text-[12px] text-[#6B6F76]">{KIND_LABEL[asset.kind]} · {formatBytes(asset.sizeBytes)} · added {new Date(asset.createdAt).toLocaleDateString()}</p></div>
        <button type="button" onClick={onClose} aria-label="Close details" className={`grid h-8 w-8 place-items-center rounded-full hover:bg-[#F1F2F4] ${FOCUS}`}><X size={16} /></button>
      </div>
      <Preview asset={asset} />
      <Fields key={asset.id} asset={asset} state={state} say={say} />
      <section aria-label="Where it is used" className="space-y-2">
        <p className="text-[13px] font-medium">Used in</p>
        <UsageList usages={usages} />
      </section>
      <div className="flex items-center gap-3">
        <a href={assetUrl(asset.preview)} target="_blank" rel="noreferrer" className={`${BTN_SECONDARY} !py-1.5 !text-[13px]`}>Open file</a>
      </div>
      <DeleteControl key={asset.id} asset={asset} usages={usages} state={state} onGone={onClose} />
    </aside>
  );
}
