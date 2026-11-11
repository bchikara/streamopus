'use client';

import { useEffect, useRef } from 'react';
import { X } from 'lucide-react';
import { SceneRenderer, type StageTile } from '@/components/stage/SceneRenderer';
import { SCENE_TEMPLATES, type SceneTemplate } from './templates';

/** Pick a starter set of scenes for the kind of show (Streamlabs themes, per show type). */

const TILES: StageTile[] = [
  { key: 'host', name: 'Host', stream: null, cameraOn: false, host: true },
  { key: 'g1', name: 'Guest', stream: null, cameraOn: false },
];
const FOCUS = 'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-black';

export function TemplateDialog({ open, onClose, onPick }: { open: boolean; onClose: () => void; onPick: (t: SceneTemplate) => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { const d = ref.current; if (!d) return; if (open && !d.open) d.showModal(); if (!open && d.open) d.close(); }, [open]);
  return (
    <dialog ref={ref} onClose={onClose} onCancel={onClose} aria-label="Add scenes from a template"
      className="m-auto w-[min(960px,calc(100vw-32px))] rounded-[20px] border border-[#E3E5E8] bg-white p-0 text-black shadow-[0_24px_80px_rgba(0,0,0,0.18)] backdrop:bg-black/30">
      <div className="flex items-center border-b border-[#E3E5E8] px-5 py-4">
        <div><h2 className="text-[18px] font-semibold">Start from a show type</h2><p className="text-[13px] text-[#6B6F76]">Adds its scenes to this setup. Everything stays editable.</p></div>
        <button type="button" onClick={onClose} aria-label="Close" className={`ml-auto grid h-9 w-9 place-items-center rounded-full hover:bg-[#F1F2F4] ${FOCUS}`}><X size={18} /></button>
      </div>
      <ul className="grid max-h-[70vh] grid-cols-1 gap-3 overflow-y-auto p-5 sm:grid-cols-2 lg:grid-cols-3">
        {open && SCENE_TEMPLATES.map((t) => {
          const scenes = t.scenes();
          const hero = scenes[t.hero] ?? scenes[0];
          return (
            <li key={t.id}>
              <button type="button" onClick={() => { onPick(t); onClose(); }} className={`w-full rounded-[16px] border border-[#E3E5E8] p-2 text-left hover:border-black ${FOCUS}`}>
                <div className="pointer-events-none overflow-hidden rounded-[10px]"><SceneRenderer tiles={TILES} scene={hero} mode="edit" /></div>
                <p className="mt-2 px-1 text-[15px] font-semibold">{t.name}</p>
                <p className="px-1 text-[13px] text-[#4A4E55]">{t.forWho}</p>
                <p className="mt-1 px-1 pb-1 text-[12px] text-[#6B6F76]">{scenes.map((s) => s.name).join(', ')}</p>
              </button>
            </li>
          );
        })}
      </ul>
    </dialog>
  );
}
