'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { Search, X } from 'lucide-react';
import type { Layer, LayerType, Scene } from '@/lib/stage/scene';
import { SOURCE_BY_TYPE, SOURCE_GROUPS } from './sources';

/**
 * Add source, the Streamlabs Desktop flow (docs/setups/07): a catalogue of
 * every source type grouped by where it comes from, the picked type explained
 * on the right with a name field, and "add an existing source" to reuse one
 * already set up in another scene. Double-click a type to add it at once.
 */

const FOCUS = 'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-black';

export function AddSourceDialog({ open, scenes, currentSceneId, onClose, onAdd, onReuse }: {
  open: boolean; scenes: Scene[]; currentSceneId: string; onClose: () => void;
  onAdd: (type: LayerType, name: string) => void; onReuse: (layer: Layer) => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [q, setQ] = useState('');
  const [picked, setPicked] = useState<LayerType>('camera');
  const [name, setName] = useState('');

  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) { d.showModal(); setQ(''); setName(''); }
    if (!open && d.open) d.close();
  }, [open]);

  const groups = useMemo(() => {
    const s = q.trim().toLowerCase();
    if (!s) return SOURCE_GROUPS;
    return SOURCE_GROUPS.map((g) => ({ ...g, items: g.items.filter((i) => `${i.label} ${i.description}`.toLowerCase().includes(s)) })).filter((g) => g.items.length);
  }, [q]);
  const existing = useMemo(() => scenes.filter((s) => s.id !== currentSceneId).flatMap((s) => s.layers.filter((l) => l.type === picked).map((l) => ({ l, scene: s.name }))), [scenes, currentSceneId, picked]);
  const kind = SOURCE_BY_TYPE[picked];
  const add = (type = picked, n = name) => { onAdd(type, n.trim() || SOURCE_BY_TYPE[type].label); onClose(); };

  return (
    <dialog ref={ref} onClose={onClose} onCancel={onClose} aria-label="Add a source"
      className="m-auto w-[min(920px,calc(100vw-32px))] rounded-[20px] border border-[#E3E5E8] bg-white p-0 text-black shadow-[0_24px_80px_rgba(0,0,0,0.18)] backdrop:bg-black/30">
      <div className="flex items-center gap-3 border-b border-[#E3E5E8] px-5 py-4">
        <h2 className="text-[18px] font-semibold">Add a source</h2>
        <label className="ml-auto flex w-[260px] items-center gap-2 rounded-full border border-[#C9CDD2] px-3 py-1.5 focus-within:border-black">
          <Search size={15} className="text-[#6B6F76]" /><span className="sr-only">Search sources</span>
          <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search sources" className="w-full bg-transparent text-[14px] outline-none" />
        </label>
        <button type="button" onClick={onClose} aria-label="Close" className={`grid h-9 w-9 place-items-center rounded-full hover:bg-[#F1F2F4] ${FOCUS}`}><X size={18} /></button>
      </div>
      <div className="grid max-h-[70vh] grid-cols-1 md:grid-cols-[minmax(0,1fr)_300px]">
        <div className="overflow-y-auto p-5">
          {groups.length === 0 && <p className="text-[14px] text-[#6B6F76]">No source matches “{q}”.</p>}
          {groups.map((g) => (
            <section key={g.title} className="mb-5 last:mb-0">
              <h3 className="mb-2 text-[13px] font-medium text-[#6B6F76]">{g.title}</h3>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                {g.items.map(({ type, label, Icon }) => (
                  <button key={type} type="button" aria-pressed={picked === type} onClick={() => setPicked(type)} onDoubleClick={() => add(type, '')}
                    className={`flex items-center gap-3 rounded-[14px] border p-3 text-left text-[14px] font-medium transition-colors ${picked === type ? 'border-black bg-[#F5F6F7]' : 'border-[#E3E5E8] hover:border-[#9AA0A8]'} ${FOCUS}`}>
                    <span className={`grid h-9 w-9 shrink-0 place-items-center rounded-[10px] ${picked === type ? 'bg-[#C7F000]' : 'bg-[#F1F2F4]'}`}><Icon size={18} /></span>{label}
                  </button>
                ))}
              </div>
            </section>
          ))}
        </div>
        <aside className="flex flex-col gap-4 border-t border-[#E3E5E8] bg-[#FAFAFB] p-5 md:border-l md:border-t-0">
          <div className="grid aspect-video place-items-center rounded-[14px] bg-[#0F1012] text-[#C7F000]"><kind.Icon size={44} strokeWidth={1.5} /></div>
          <div><p className="text-[16px] font-semibold">{kind.label}</p><p className="mt-1 text-[14px] leading-snug text-[#4A4E55]">{kind.description}</p></div>
          <label className="block text-[12px] text-[#6B6F76]">Name
            <input value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && add()} placeholder={kind.label} className="mt-0.5 w-full rounded-[10px] border border-[#C9CDD2] bg-white px-3 py-2 text-[14px] text-black outline-none focus:border-black" />
          </label>
          <button type="button" onClick={() => add()} className={`rounded-full bg-black px-4 py-2.5 text-[14px] font-semibold text-white hover:bg-[#2B2E33] ${FOCUS}`}>Add {kind.label.toLowerCase()}</button>
          {existing.length > 0 && (
            <div>
              <p className="mb-1.5 text-[12px] text-[#6B6F76]">Or reuse one from another scene</p>
              <ul className="max-h-[140px] space-y-1 overflow-y-auto">
                {existing.map(({ l, scene }) => (
                  <li key={l.id}><button type="button" onClick={() => { onReuse(l); onClose(); }} className={`w-full truncate rounded-[10px] px-2.5 py-1.5 text-left text-[13px] hover:bg-white hover:shadow-[0_0_0_1px_#E3E5E8] ${FOCUS}`}>{l.name} <span className="text-[#9AA0A8]">in {scene}</span></button></li>
                ))}
              </ul>
            </div>
          )}
        </aside>
      </div>
    </dialog>
  );
}
