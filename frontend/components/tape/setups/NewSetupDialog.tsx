'use client';

import { useEffect, useRef, useState } from 'react';
import { ArrowRight, Loader2, Plus, X } from 'lucide-react';
import { SceneRenderer, type StageTile } from '@/components/stage/SceneRenderer';
import { SCENE_TEMPLATES, type SceneTemplate } from './scenes/templates';

/**
 * Start a setup: one click on a starting point creates it and opens the scene
 * editor (Confluence and Adobe Express galleries land straight in the editor;
 * Streamlabs themes install in one click into your scenes). No name to type
 * first: it is named after the template and renamed in the editor's title.
 * Stream keys come later, so nothing blocks starting.
 */

const FOCUS = 'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-black';
const TILES: StageTile[] = [{ key: 'h', name: 'You', stream: null, cameraOn: false, host: true }, { key: 'g', name: 'Guest', stream: null, cameraOn: false }];

export function NewSetupDialog({ open, onClose, onCreate, busy, error, mine = [] }: { open: boolean; onClose: () => void; onCreate: (t: SceneTemplate | null) => void; busy: string | null; error: string | null; /** The user's own setup templates, listed first. */ mine?: SceneTemplate[] }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { const d = ref.current; if (!d) return; if (open && !d.open) d.showModal(); if (!open && d.open) d.close(); }, [open]);
  const [hover, setHover] = useState<string | null>(null);
  const card = `group flex w-full flex-col rounded-[18px] border-2 p-2 text-left transition-[border-color,box-shadow] disabled:opacity-60 ${FOCUS}`;
  return (
    <dialog ref={ref} onClose={onClose} onCancel={onClose} aria-label="Start a setup" className="m-auto w-[min(1040px,calc(100vw-32px))] rounded-[24px] border-2 border-black bg-white p-0 text-black shadow-[0_6px_0_0_#000] backdrop:bg-black/30">
      <div className="flex items-start gap-3 px-6 pb-2 pt-5">
        <div>
          <h2 className="font-tape-display text-[30px] font-medium leading-tight">Start a setup</h2>
          <p className="mt-1 text-[15px] text-[#4A4E55]">Pick a starting point. It opens in the scene editor, where you can change everything. Name and stream keys come later.</p>
        </div>
        <button type="button" onClick={onClose} aria-label="Close" className={`ml-auto grid h-9 w-9 shrink-0 place-items-center rounded-full hover:bg-[#F6F7F8] ${FOCUS}`}><X size={18} /></button>
      </div>
      {error && <p role="alert" className="mx-6 mt-2 rounded-[12px] bg-[#FFF1EE] px-3 py-2 text-[14px] text-[#7A1A0B]">{error}</p>}
      <div className="max-h-[72vh] overflow-y-auto px-6 pb-6 pt-3">
        <ul className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {[...mine, ...SCENE_TEMPLATES].map((t) => {
            const scenes = t.scenes();
            const working = busy === t.id;
            return (
              <li key={t.id}>
                <button type="button" disabled={!!busy} onClick={() => onCreate(t)} onMouseEnter={() => setHover(t.id)} onMouseLeave={() => setHover(null)}
                  className={`${card} ${working || hover === t.id ? 'border-black shadow-[0_4px_0_0_#000]' : 'border-[#E3E5E8]'}`}>
                  <span className="pointer-events-none block overflow-hidden rounded-[12px]" aria-hidden><SceneRenderer tiles={TILES} scene={scenes[t.hero] ?? scenes[0]} mode="edit" /></span>
                  <span className="mt-3 flex items-center gap-2 px-1.5">
                    <span className="font-tape-display text-[20px] font-medium leading-tight">{t.name}</span>
                    {t.mine && <span className="rounded-full bg-[#F6F7F8] px-2 py-0.5 text-[11px] font-semibold">Yours</span>}
                  </span>
                  <span className="mt-1 block px-1.5 text-[14px] text-[#4A4E55]">{scenes.map((s) => s.name).join(' · ')}</span>
                  <span className={`mt-3 flex items-center gap-1.5 px-1.5 pb-1 text-[14px] font-semibold ${working || hover === t.id ? 'text-black' : 'text-[#6B6F76]'}`}>
                    {working ? <><Loader2 size={15} className="animate-spin" /> Opening the editor</> : <>Use this <ArrowRight size={15} /></>}
                  </span>
                </button>
              </li>
            );
          })}
          <li>
            <button type="button" disabled={!!busy} onClick={() => onCreate(null)} className={`${card} h-full min-h-[220px] items-center justify-center border-dashed border-[#C9CDD2] text-center hover:border-black`}>
              {busy === 'blank' ? <Loader2 className="animate-spin" size={22} /> : <Plus size={24} />}
              <span className="mt-2 font-tape-display text-[20px] font-medium">Blank</span>
              <span className="mt-1 text-[14px] text-[#4A4E55]">One scene with everyone on stage</span>
            </button>
          </li>
        </ul>
      </div>
    </dialog>
  );
}
