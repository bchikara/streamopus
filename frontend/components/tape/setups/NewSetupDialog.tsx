'use client';

import { useEffect, useRef, useState } from 'react';
import { Plus, X } from 'lucide-react';
import { SceneRenderer, type StageTile } from '@/components/stage/SceneRenderer';
import { SCENE_TEMPLATES, type SceneTemplate } from './scenes/templates';

/**
 * New setup (Streamlabs: new scene collection from a theme): name it and pick
 * the kind of show, or start blank. Stream keys come later, so nothing blocks
 * starting.
 */

const FOCUS = 'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-black';
const TILES: StageTile[] = [{ key: 'h', name: 'Host', stream: null, cameraOn: false, host: true }, { key: 'g', name: 'Guest', stream: null, cameraOn: false }];

export function NewSetupDialog({ open, onClose, onCreate, busy, error, mine = [] }: { open: boolean; onClose: () => void; onCreate: (name: string, t: SceneTemplate | null) => void; busy: boolean; error: string | null; /** The user's own setup templates, listed first. */ mine?: SceneTemplate[] }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [name, setName] = useState('');
  const [pick, setPick] = useState<SceneTemplate | null>(SCENE_TEMPLATES[0]);
  useEffect(() => { const d = ref.current; if (!d) return; if (open && !d.open) { d.showModal(); setName(''); setPick(SCENE_TEMPLATES[0]); } if (!open && d.open) d.close(); }, [open]);
  const finalName = name.trim() || (pick ? pick.name : 'New setup');
  return (
    <dialog ref={ref} onClose={onClose} onCancel={onClose} aria-label="New setup" className="m-auto w-[min(980px,calc(100vw-32px))] rounded-[20px] border border-[#E3E5E8] bg-white p-0 text-black shadow-[0_24px_80px_rgba(0,0,0,0.18)] backdrop:bg-black/30">
      <div className="flex items-center gap-3 border-b border-[#E3E5E8] px-5 py-4">
        <h2 className="text-[18px] font-semibold">New setup</h2>
        <button type="button" onClick={onClose} aria-label="Close" className={`ml-auto grid h-9 w-9 place-items-center rounded-full hover:bg-[#F1F2F4] ${FOCUS}`}><X size={18} /></button>
      </div>
      <div className="max-h-[70vh] overflow-y-auto p-5">
        <label className="block text-[13px] text-[#6B6F76]">Name
          <input autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder={pick ? pick.name : 'New setup'} className="mt-1 w-full max-w-[420px] rounded-[12px] border border-[#C9CDD2] px-3 py-2.5 text-[15px] text-black outline-none focus:border-black" />
        </label>
        <p className="mb-2 mt-5 text-[13px] text-[#6B6F76]">Start from</p>
        <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {[...mine, ...SCENE_TEMPLATES].map((t) => {
            const scenes = t.scenes();
            return (
              <li key={t.id}>
                <button type="button" aria-pressed={pick?.id === t.id} onClick={() => setPick(t)} className={`w-full rounded-[16px] border p-2 text-left ${pick?.id === t.id ? 'border-black ring-1 ring-black' : 'border-[#E3E5E8] hover:border-[#9AA0A8]'} ${FOCUS}`}>
                  <span className="pointer-events-none block overflow-hidden rounded-[10px]" aria-hidden><SceneRenderer tiles={TILES} scene={scenes[t.hero] ?? scenes[0]} mode="edit" /></span>
                  <span className="mt-2 block px-1 text-[14px] font-semibold">{t.name}</span>
                  <span className="block px-1 pb-1 text-[12px] text-[#6B6F76]">{t.mine && <b className="mr-1 font-semibold text-black">Yours ·</b>}{scenes.length} scene{scenes.length === 1 ? '' : 's'}: {scenes.map((s) => s.name).join(', ')}</span>
                </button>
              </li>
            );
          })}
          <li>
            <button type="button" aria-pressed={pick === null} onClick={() => setPick(null)} className={`grid h-full min-h-[150px] w-full place-items-center rounded-[16px] border border-dashed p-2 text-center ${pick === null ? 'border-black ring-1 ring-black' : 'border-[#C9CDD2] hover:border-black'} ${FOCUS}`}>
              <span><Plus className="mx-auto" size={22} /><span className="mt-1 block text-[14px] font-semibold">Blank</span><span className="block text-[12px] text-[#6B6F76]">One scene with everyone on stage</span></span>
            </button>
          </li>
        </ul>
      </div>
      <div className="flex items-center gap-3 border-t border-[#E3E5E8] px-5 py-4">
        {error && <p role="alert" className="text-[13px] text-[#C42A14]">{error}</p>}
        <p className="text-[13px] text-[#6B6F76]">You can add where it streams to afterwards.</p>
        <button type="button" disabled={busy} onClick={() => onCreate(finalName, pick)} className={`ml-auto rounded-full bg-[#C7F000] px-5 py-2.5 text-[14px] font-semibold disabled:opacity-50 ${FOCUS}`}>{busy ? 'Creating…' : `Create ${finalName}`}</button>
      </div>
    </dialog>
  );
}
