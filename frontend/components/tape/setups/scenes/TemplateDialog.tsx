'use client';

import { useEffect, useRef } from 'react';
import { Trash2, X } from 'lucide-react';
import { SceneRenderer, type StageTile } from '@/components/stage/SceneRenderer';
import { SCENE_TEMPLATES, type SceneTemplate } from './templates';
import { assetUrl } from '@/lib/stage/assets';
import type { Brand } from '@/lib/stage/brand';
import { useBrand } from './ColorField';
import { ICON_BTN_SM } from '@/components/tape/ui';


const TILES: StageTile[] = [
  { key: 'host', name: 'Host', stream: null, cameraOn: false, host: true },
  { key: 'g1', name: 'Guest', stream: null, cameraOn: false },
];
const FOCUS = 'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-black';

function Card({ t, onPick, onDelete, brand }: { t: SceneTemplate; onPick: () => void; onDelete?: () => void; brand: Brand }) {
  const scenes = t.scenes();
  const hero = scenes[t.hero] ?? scenes[0];
  return (
    <li className="relative">
      <button type="button" onClick={onPick} className={`w-full rounded-[16px] border border-[#E3E5E8] p-2 text-left hover:border-black ${FOCUS}`}>
        <div className="pointer-events-none relative isolate z-0 overflow-hidden rounded-[10px]" aria-hidden>{hero && <SceneRenderer tiles={TILES} scene={hero} scenes={scenes} mode="edit" asset={assetUrl} brand={brand} />}</div>
        <p className="mt-2 px-1 text-[15px] font-semibold">{t.name}</p>
        <p className="px-1 text-[13px] text-[#4A4E55]">{t.forWho}</p>
        <p className="mt-1 px-1 pb-1 text-[12px] text-[#6B6F76]">{scenes.map((s) => s.name).join(', ')}</p>
      </button>
      {onDelete && <button type="button" onClick={onDelete} aria-label={`Delete ${t.name}`} title="Delete this template" className={`absolute right-3 top-3 z-10 ${ICON_BTN_SM} hover:text-[#C42A14]`}><Trash2 size={15} aria-hidden /></button>}
    </li>
  );
}

/**
 * Pick scenes to add: the user's own presets and setup templates first, then
 * the starter show types (Streamlabs themes, per show type). Previews use the
 * setup's brand, which is what the scenes will look like once added.
 */
export function TemplateDialog({ open, onClose, onPick, mine = [], onDelete }: { open: boolean; onClose: () => void; onPick: (t: SceneTemplate) => void; mine?: SceneTemplate[]; onDelete?: (t: SceneTemplate) => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const brand = useBrand();
  useEffect(() => { const d = ref.current; if (!d) return; if (open && !d.open) d.showModal(); if (!open && d.open) d.close(); }, [open]);
  const pick = (t: SceneTemplate) => { onPick(t); onClose(); };
  return (
    <dialog ref={ref} onClose={onClose} onCancel={onClose} aria-label="Add scenes from a template"
      className="m-auto w-[min(960px,calc(100vw-32px))] rounded-[20px] border-2 border-black bg-white p-0 text-black shadow-[0_6px_0_0_#000] backdrop:bg-black/30">
      <div className="flex items-center border-b border-[#E3E5E8] px-5 py-4">
        <div><h2 className="text-[18px] font-semibold">Add scenes</h2><p className="text-[13px] text-[#6B6F76]">Adds a copy to this setup. Everything stays editable.</p></div>
        <button type="button" onClick={onClose} aria-label="Close" className={`ml-auto grid h-9 w-9 place-items-center rounded-full hover:bg-[#F1F2F4] ${FOCUS}`}><X size={18} aria-hidden /></button>
      </div>
      <div className="max-h-[70vh] space-y-5 overflow-y-auto p-5">
        {open && mine.length > 0 && (
          <section aria-label="Your presets and templates">
            <h3 className="mb-2 text-[13px] font-semibold uppercase tracking-[0.06em] text-[#6B6F76]">Yours</h3>
            <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">{mine.map((t) => <Card key={t.id} t={t} brand={brand} onPick={() => pick(t)} onDelete={onDelete ? () => onDelete(t) : undefined} />)}</ul>
          </section>
        )}
        <section aria-label="Show types">
          {mine.length > 0 && <h3 className="mb-2 text-[13px] font-semibold uppercase tracking-[0.06em] text-[#6B6F76]">Show types</h3>}
          <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">{open && SCENE_TEMPLATES.map((t) => <Card key={t.id} t={t} brand={brand} onPick={() => pick(t)} />)}</ul>
        </section>
      </div>
    </dialog>
  );
}
