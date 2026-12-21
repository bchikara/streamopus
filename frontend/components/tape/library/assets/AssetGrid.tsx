'use client';

import { Film, Image as ImageIcon, Music } from 'lucide-react';
import { assetUrl } from '@/lib/stage/assets';
import { formatBytes, KIND_LABEL, type Asset } from '@/lib/assets/library';
import { CARD_PICK, FOCUS } from '../../ui';

/**
 * One grid (or list) of library files, used by the Library's Assets view and by every "From your library"
 * picker, so a file looks the same wherever it is chosen (Canva's Uploads panel: the same tiles in the
 * library and inside each editor's side panel). Pictures show themselves, videos their first frame,
 * sounds an icon; each tile says how many places use it.
 */

const ICON = { image: ImageIcon, video: Film, sound: Music } as const;

function Thumb({ asset, size }: { asset: Asset; size: 'tile' | 'row' }) {
  const box = size === 'tile' ? 'aspect-video w-full rounded-[14px]' : 'h-10 w-16 shrink-0 rounded-[8px]';
  const Icon = ICON[asset.kind];
  if (asset.kind === 'image') {
    // eslint-disable-next-line @next/next/no-img-element -- the creator's own stored file, behind a signed redirect
    return <img src={assetUrl(asset.preview)} alt="" loading="lazy" className={`${box} bg-[#E9EBEE] object-contain`} />;
  }
  if (asset.kind === 'video') {
    return <video src={`${assetUrl(asset.preview)}#t=0.5`} preload="metadata" muted playsInline aria-hidden className={`${box} bg-[#1B1D21] object-cover`} />;
  }
  return <span aria-hidden className={`${box} grid place-items-center bg-[#E9EBEE] text-[#4A4E55]`}><Icon size={size === 'tile' ? 28 : 18} /></span>;
}

const usedText = (n: number) => (n === 0 ? 'Not used' : n === 1 ? 'Used in 1 place' : `Used in ${n} places`);

export function AssetGrid({ assets, view, selectedId, onSelect, label }: {
  assets: Asset[]; view: 'grid' | 'list'; selectedId: string | null; onSelect: (a: Asset) => void; label: string;
}) {
  if (view === 'list') {
    return (
      <ul aria-label={label} className="tape-list divide-y divide-[#E3E5E8] rounded-[20px] border-[1.5px] border-black bg-white" data-testid="asset-list">
        {assets.map((a) => (
          <li key={a.id}>
            <button type="button" aria-pressed={selectedId === a.id} onClick={() => onSelect(a)} data-testid="asset-item" data-asset-name={a.name}
              className={`flex w-full items-center gap-3 px-3 py-2 text-left hover:bg-[#F6F7F8] aria-pressed:bg-[#F6F7F8] ${FOCUS}`}>
              <Thumb asset={a} size="row" />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[14px] font-medium">{a.name}</span>
                <span className="block truncate text-[12px] text-[#6B6F76]">{KIND_LABEL[a.kind]} · {formatBytes(a.sizeBytes)}{a.tags.length ? ` · ${a.tags.map((t) => `#${t}`).join(' ')}` : ''}</span>
              </span>
              <span className={`shrink-0 text-[12px] ${a.usedIn ? 'text-black' : 'text-[#6B6F76]'}`}>{usedText(a.usedIn)}</span>
            </button>
          </li>
        ))}
      </ul>
    );
  }
  return (
    <ul aria-label={label} className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-4" data-testid="asset-grid">
      {assets.map((a) => (
        <li key={a.id}>
          <button type="button" aria-pressed={selectedId === a.id} onClick={() => onSelect(a)} data-testid="asset-item" data-asset-name={a.name} className={`block w-full text-left ${CARD_PICK}`}>
            <Thumb asset={a} size="tile" />
            <span className="mt-2 block truncate px-1 text-[14px] font-medium">{a.name}</span>
            <span className="flex items-center justify-between gap-2 px-1 pb-0.5 text-[12px] text-[#6B6F76]">
              <span>{KIND_LABEL[a.kind]} · {formatBytes(a.sizeBytes)}</span>
              <span className={a.usedIn ? 'text-black' : ''}>{a.usedIn ? `In ${a.usedIn}` : 'Unused'}</span>
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
}
