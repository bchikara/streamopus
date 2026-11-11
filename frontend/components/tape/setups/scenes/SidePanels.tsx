'use client';

import { ArrowDown, ArrowUp, Copy, Eye, EyeOff, Lock, Plus, Trash2, Unlock } from 'lucide-react';
import type { Layer, Scene } from '@/lib/stage/scene';

/** Scene list and layer list, OBS-style: the docks on the left of the editor. */

const FOCUS = 'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-black';
const ICON = `grid h-7 w-7 shrink-0 place-items-center rounded-[8px] text-[#6B6F76] hover:bg-[#EEF0F2] hover:text-black disabled:opacity-30 ${FOCUS}`;

export function SceneList({ scenes, current, onPick, onAdd, onRename, onMove, onDuplicate, onDelete }: {
  scenes: Scene[]; current: string; onPick: (id: string) => void; onAdd: () => void; onRename: (id: string, name: string) => void;
  onMove: (id: string, dir: -1 | 1) => void; onDuplicate: (id: string) => void; onDelete: (id: string) => void;
}) {
  return (
    <section aria-label="Scenes">
      <div className="mb-2 flex items-center justify-between"><h3 className="text-[13px] font-medium text-[#6B6F76]">Scenes</h3><button type="button" onClick={onAdd} aria-label="Add scene" className={ICON}><Plus size={15} /></button></div>
      <ul className="space-y-1">
        {scenes.map((s, i) => (
          <li key={s.id} className={`group flex items-center gap-1 rounded-[10px] pr-1 ${s.id === current ? 'bg-black text-white' : 'hover:bg-[#F5F6F7]'}`}>
            <input aria-label="Scene name" value={s.name} onFocus={() => onPick(s.id)} onClick={() => onPick(s.id)} onChange={(e) => onRename(s.id, e.target.value)} className="min-w-0 flex-1 cursor-pointer bg-transparent px-2.5 py-2 text-[14px] font-medium outline-none" />
            <span className="hidden gap-0.5 group-hover:flex group-focus-within:flex">
              <button type="button" aria-label="Move scene up" disabled={i === 0} onClick={() => onMove(s.id, -1)} className={ICON}><ArrowUp size={13} /></button>
              <button type="button" aria-label="Move scene down" disabled={i === scenes.length - 1} onClick={() => onMove(s.id, 1)} className={ICON}><ArrowDown size={13} /></button>
              <button type="button" aria-label="Duplicate scene" onClick={() => onDuplicate(s.id)} className={ICON}><Copy size={13} /></button>
              <button type="button" aria-label="Delete scene" disabled={scenes.length === 1} onClick={() => onDelete(s.id)} className={ICON}><Trash2 size={13} /></button>
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

export function LayerList({ layers, selected, onSelect, onToggle, onMove, onDuplicate, onDelete }: {
  layers: Layer[]; selected: string | null; onSelect: (id: string) => void;
  onToggle: (id: string, key: 'visible' | 'locked') => void; onMove: (id: string, dir: -1 | 1) => void;
  onDuplicate: (id: string) => void; onDelete: (id: string) => void;
}) {
  // Shown top layer first, like OBS; the stored order is bottom to top.
  const shown = [...layers].reverse();
  return (
    <section aria-label="Layers">
      <h3 className="mb-2 text-[13px] font-medium text-[#6B6F76]">Layers <span className="text-[#9AA0A8]">(top first)</span></h3>
      {shown.length === 0 && <p className="text-[13px] text-[#6B6F76]">No layers yet. Add one below the canvas.</p>}
      <ul className="space-y-1">
        {shown.map((l, i) => (
          <li key={l.id} className={`flex items-center gap-1 rounded-[10px] pr-1 ${l.id === selected ? 'bg-[#F5F6F7] ring-1 ring-black' : 'hover:bg-[#F5F6F7]'}`}>
            <button type="button" aria-label={l.visible ? `Hide ${l.name}` : `Show ${l.name}`} onClick={() => onToggle(l.id, 'visible')} className={ICON}>{l.visible ? <Eye size={14} /> : <EyeOff size={14} />}</button>
            <button type="button" aria-label={l.locked ? `Unlock ${l.name}` : `Lock ${l.name}`} onClick={() => onToggle(l.id, 'locked')} className={ICON}>{l.locked ? <Lock size={14} /> : <Unlock size={14} />}</button>
            <button type="button" onClick={() => onSelect(l.id)} className={`min-w-0 flex-1 truncate py-2 text-left text-[14px] ${l.visible ? '' : 'text-[#9AA0A8]'} ${FOCUS}`}>{l.name}</button>
            <button type="button" aria-label="Bring forward" disabled={i === 0} onClick={() => onMove(l.id, 1)} className={ICON}><ArrowUp size={13} /></button>
            <button type="button" aria-label="Send backward" disabled={i === shown.length - 1} onClick={() => onMove(l.id, -1)} className={ICON}><ArrowDown size={13} /></button>
            <button type="button" aria-label={`Duplicate ${l.name}`} onClick={() => onDuplicate(l.id)} className={ICON}><Copy size={13} /></button>
            <button type="button" aria-label={`Delete ${l.name}`} onClick={() => onDelete(l.id)} className={ICON}><Trash2 size={13} /></button>
          </li>
        ))}
      </ul>
    </section>
  );
}
