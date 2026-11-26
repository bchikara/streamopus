'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { MoreHorizontal, Plus } from 'lucide-react';
import { SceneRenderer, type StageTile } from '@/components/stage/SceneRenderer';
import { assetUrl } from '@/lib/stage/assets';
import { PlatformMark } from './PlatformMark';
import type { Setup } from './api';
import type { Brand } from '@/lib/stage/brand';
import { CARD, CARD_NEW, CHIP, FOCUS, MENU, MENU_ITEM } from '../ui';
import { useFocusScope } from '@/lib/a11y/useFocusScope';
import { rovingKeyDown } from '@/lib/a11y/roving';

/**
 * All setups as cards (Streamlabs' scene-collection manager, Figma's file
 * browser): a live thumbnail of the first scene, what is inside, where it
 * streams, when it was last used, and the everyday actions in a menu.
 */

const TILES: StageTile[] = [{ key: 'h', name: 'Host', stream: null, cameraOn: false, host: true }, { key: 'g', name: 'Guest', stream: null, cameraOn: false }];

export const usedText = (iso: string | null) => (iso ? `Used ${new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}` : 'Not used yet');

export interface CardActions { open: (s: Setup) => void; rename: (s: Setup, name: string) => void; duplicate: (s: Setup) => void; makeDefault: (s: Setup) => void; remove: (s: Setup) => void }

function CardMenu({ s, act, onRename }: { s: Setup; act: CardActions; onRename: () => void }) {
  const [open, setOpen] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: PointerEvent) => { if (!ref.current?.contains(e.target as Node)) { setOpen(false); setConfirm(false); } };
    window.addEventListener('pointerdown', close);
    return () => window.removeEventListener('pointerdown', close);
  }, [open]);
  const item = MENU_ITEM;
  // Focus moves into the menu, Escape or Tab-out closes it, focus returns to the "More" button.
  const menu = useFocusScope(open, () => { setOpen(false); setConfirm(false); }, { trap: false });
  return (
    <div ref={ref} className="relative">
      <button type="button" aria-label={`More for ${s.name}`} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((v) => !v)} className={`grid h-8 w-8 place-items-center rounded-full hover:bg-[#F1F2F4] ${FOCUS}`}><MoreHorizontal size={18} aria-hidden /></button>
      {open && (
        <div ref={menu} role={confirm ? 'group' : 'menu'} aria-label={confirm ? `Delete ${s.name}` : `Actions for ${s.name}`} onKeyDown={(e) => { if (!confirm) rovingKeyDown(e, '[role="menuitem"]', { orientation: 'vertical' }); }} className={`absolute right-0 z-20 mt-1 w-[220px] ${MENU}`}>
          {confirm ? (
            <div className="space-y-2 p-2 text-[13px]">
              <p>Delete <b>{s.name}</b>? Its scenes and saved stream keys go with it.</p>
              <div className="flex gap-1.5"><button type="button" onClick={() => act.remove(s)} className={`rounded-full bg-[#C42A14] px-3 py-1 font-semibold text-white ${FOCUS}`}>Delete</button><button type="button" autoFocus onClick={() => setConfirm(false)} className={`rounded-full px-3 py-1 hover:bg-[#F1F2F4] ${FOCUS}`}>Keep</button></div>
            </div>
          ) : (
            <>
              <Link role="menuitem" href={`/dashboard/setups/${s.id}/scenes`} className={item}>Open scene editor</Link>
              <button type="button" role="menuitem" onClick={() => { setOpen(false); onRename(); }} className={item}>Rename</button>
              <button type="button" role="menuitem" onClick={() => { setOpen(false); act.duplicate(s); }} className={item}>Duplicate</button>
              {!s.isDefault && <button type="button" role="menuitem" onClick={() => { setOpen(false); act.makeDefault(s); }} className={item}>Make default</button>}
              <button type="button" role="menuitem" onClick={() => setConfirm(true)} className={`${item} text-[#C42A14]`}>Delete…</button>
            </>
          )}
        </div>
      )}
    </div>
  );
}

function SetupCard({ s, act, brand }: { s: Setup; act: CardActions; brand?: Brand }) {
  const [renaming, setRenaming] = useState(false);
  const first = s.scenes[0];
  return (
    <li className={`group border-2 border-transparent transition-colors hover:border-black ${CARD}`}>
      <button type="button" onClick={() => act.open(s)} className={`block w-full overflow-hidden rounded-[12px] ${FOCUS}`} aria-label={`Open ${s.name}`}>
        <span className="pointer-events-none block" aria-hidden>{first && <SceneRenderer tiles={TILES} scene={first} scenes={s.scenes} mode="edit" asset={assetUrl} brand={brand} />}</span>
      </button>
      <div className="flex items-start gap-2 px-1.5 pb-1 pt-2.5">
        <div className="min-w-0 flex-1">
          {renaming ? (
            <input autoFocus defaultValue={s.name} aria-label="Setup name" onBlur={(e) => { setRenaming(false); if (e.target.value.trim() && e.target.value.trim() !== s.name) act.rename(s, e.target.value.trim()); }} onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); if (e.key === 'Escape') setRenaming(false); }} className="w-full rounded-[8px] border border-black px-2 py-0.5 text-[16px] font-semibold outline-none focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-black" />
          ) : (
            <p className="flex items-center gap-2"><span className="truncate text-[16px] font-semibold">{s.name}</span>{s.isDefault && <span className="shrink-0 rounded-full bg-[#C7F000] px-2 py-0.5 text-[11px] font-semibold">Default</span>}</p>
          )}
          <p className="mt-0.5 text-[13px] text-[#6B6F76]">{s.scenes.length} scene{s.scenes.length === 1 ? '' : 's'} · {s.quality} · {usedText(s.lastUsedAt)}</p>
          <div className="mt-2 flex items-center gap-1.5">
            {s.destinations.length ? s.destinations.map((d) => <PlatformMark key={d.id} platform={d.platform} className="h-6 w-6" />)
              : <span className={CHIP}>No destinations yet</span>}
          </div>
        </div>
        <CardMenu s={s} act={act} onRename={() => setRenaming(true)} />
      </div>
    </li>
  );
}

export function SetupGallery({ setups, act, onNew, brands = [] }: { setups: Setup[]; act: CardActions; onNew: () => void; brands?: Brand[] }) {
  return (
    <ul className="mt-8 grid grid-cols-1 gap-5 sm:grid-cols-2 xl:grid-cols-3">
      {setups.map((s) => <SetupCard key={s.id} s={s} act={act} brand={brands.find((b) => b.id === s.brandId)} />)}
      <li>
        <button type="button" onClick={onNew} className={`grid h-full min-h-[260px] w-full place-items-center text-center ${CARD_NEW}`}>
          <span><Plus size={26} className="mx-auto" aria-hidden /><span className="mt-2 block text-[15px] font-semibold">New setup</span><span className="block text-[13px] text-[#6B6F76]">Start from a show type or blank</span></span>
        </button>
      </li>
    </ul>
  );
}
