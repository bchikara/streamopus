'use client';

import { useState } from 'react';
import { Reorder, useDragControls } from 'framer-motion';
import { Copy, Eye, EyeOff, GripVertical, LayoutTemplate, Lock, Plus, Trash2, Unlock } from 'lucide-react';
import { SceneRenderer, type StageTile } from '@/components/stage/SceneRenderer';
import { assetUrl } from '@/lib/stage/assets';
import type { Layer, Scene } from '@/lib/stage/scene';
import { SOURCE_BY_TYPE } from './sources';

/**
 * Scenes and Sources docks (Streamlabs/OBS, Figma's layer panel): drag a row
 * to reorder it, double-click a name to rename, eye and lock inline. Scenes
 * show a live thumbnail drawn by the real renderer.
 */

const FOCUS = 'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-black';
const ICON = `grid h-7 w-7 shrink-0 place-items-center rounded-[8px] text-[#6B6F76] hover:bg-[#E7E9EC] hover:text-black disabled:opacity-30 ${FOCUS}`;
const THUMB_TILES: StageTile[] = [
  { key: 'host', name: 'Host', stream: null, cameraOn: false, host: true },
  { key: 'g1', name: 'Guest 1', stream: null, cameraOn: false },
];

function Rename({ value, onDone, className }: { value: string; onDone: (v: string) => void; className: string }) {
  const [v, setV] = useState(value);
  return <input autoFocus aria-label="Name" value={v} onChange={(e) => setV(e.target.value)} onBlur={() => onDone(v.trim() || value)} onKeyDown={(e) => { if (e.key === 'Enter') onDone(v.trim() || value); if (e.key === 'Escape') onDone(value); }} onPointerDown={(e) => e.stopPropagation()} className={`${className} rounded-[6px] bg-white px-1 outline outline-2 outline-black`} />;
}

function SceneRow({ s, current, only, onPick, onRename, onDuplicate, onDelete, onDragEnd }: {
  s: Scene; current: boolean; only: boolean; onPick: () => void; onRename: (n: string) => void; onDuplicate: () => void; onDelete: () => void; onDragEnd: () => void;
}) {
  const [editing, setEditing] = useState(false);
  return (
    <Reorder.Item value={s} onDragEnd={onDragEnd} className="group relative list-none" whileDrag={{ scale: 1.03, zIndex: 10 }}>
      <div role="button" tabIndex={0} aria-current={current || undefined} onClick={onPick} onKeyDown={(e) => e.key === 'Enter' && onPick()} onDoubleClick={() => setEditing(true)}
        className={`cursor-grab rounded-[12px] p-1.5 active:cursor-grabbing ${current ? 'bg-white shadow-[0_0_0_2px_#0A0A0A]' : 'hover:bg-white'} ${FOCUS}`}>
        <div className="pointer-events-none overflow-hidden rounded-[8px]"><SceneRenderer tiles={THUMB_TILES} scene={s} mode="edit" asset={assetUrl} /></div>
        <div className="mt-1.5 flex items-center gap-1 px-0.5">
          {editing ? <Rename value={s.name} className="min-w-0 flex-1 text-[13px] font-medium" onDone={(n) => { setEditing(false); onRename(n); }} />
            : <span className="min-w-0 flex-1 truncate text-[13px] font-medium">{s.name}</span>}
          <span className="flex gap-0.5 opacity-0 group-hover:opacity-100 group-focus-within:opacity-100">
            <button type="button" aria-label={`Duplicate ${s.name}`} onClick={(e) => { e.stopPropagation(); onDuplicate(); }} className={ICON}><Copy size={13} /></button>
            <button type="button" aria-label={`Delete ${s.name}`} disabled={only} onClick={(e) => { e.stopPropagation(); onDelete(); }} className={ICON}><Trash2 size={13} /></button>
          </span>
        </div>
      </div>
    </Reorder.Item>
  );
}

export function SceneList({ scenes, current, onPick, onAdd, onTemplates, onRename, onReorder, onReorderEnd, onDuplicate, onDelete }: {
  scenes: Scene[]; current: string; onPick: (id: string) => void; onAdd: () => void; onTemplates: () => void; onRename: (id: string, name: string) => void;
  onReorder: (next: Scene[]) => void; onReorderEnd: () => void; onDuplicate: (id: string) => void; onDelete: (id: string) => void;
}) {
  return (
    <section aria-label="Scenes">
      <div className="mb-2 flex items-center gap-1">
        <h3 className="flex-1 text-[13px] font-semibold">Scenes</h3>
        <button type="button" onClick={onTemplates} aria-label="Add scenes from a template" title="Add scenes from a template" className={ICON}><LayoutTemplate size={15} /></button>
        <button type="button" onClick={onAdd} aria-label="Add a blank scene" title="Add a blank scene" className={ICON}><Plus size={15} /></button>
      </div>
      <Reorder.Group axis="y" values={scenes} onReorder={onReorder} className="space-y-1.5">
        {scenes.map((s) => (
          <SceneRow key={s.id} s={s} current={s.id === current} only={scenes.length === 1} onPick={() => onPick(s.id)} onRename={(n) => onRename(s.id, n)} onDuplicate={() => onDuplicate(s.id)} onDelete={() => onDelete(s.id)} onDragEnd={onReorderEnd} />
        ))}
      </Reorder.Group>
    </section>
  );
}

function LayerRow({ l, selected, onSelect, onToggle, onRename, onDuplicate, onDelete, onDragEnd, onMenu }: {
  l: Layer; selected: boolean; onSelect: () => void; onMenu: (x: number, y: number) => void; onToggle: (k: 'visible' | 'locked') => void; onRename: (n: string) => void;
  onDuplicate: () => void; onDelete: () => void; onDragEnd: () => void;
}) {
  const controls = useDragControls();
  const [editing, setEditing] = useState(false);
  const { Icon } = SOURCE_BY_TYPE[l.type];
  return (
    <Reorder.Item value={l} dragListener={false} dragControls={controls} onDragEnd={onDragEnd} onContextMenu={(e: React.MouseEvent) => { e.preventDefault(); onSelect(); onMenu(e.clientX, e.clientY); }} whileDrag={{ scale: 1.02, zIndex: 10, boxShadow: '0 8px 24px rgba(0,0,0,0.12)' }}
      className={`group flex list-none items-center gap-1 rounded-[10px] pr-1 ${selected ? 'bg-white shadow-[0_0_0_1.5px_#0A0A0A]' : 'hover:bg-white'}`}>
      <span onPointerDown={(e) => controls.start(e)} aria-hidden className="grid h-8 w-5 shrink-0 cursor-grab touch-none place-items-center text-[#B5BAC1] active:cursor-grabbing"><GripVertical size={14} /></span>
      <span className={`grid h-6 w-6 shrink-0 place-items-center rounded-[6px] ${selected ? 'bg-[#C7F000]' : 'bg-[#E7E9EC]'}`}><Icon size={13} /></span>
      {editing ? <Rename value={l.name} className="min-w-0 flex-1 py-1 text-[13px]" onDone={(n) => { setEditing(false); onRename(n); }} />
        : <button type="button" onClick={onSelect} onDoubleClick={() => setEditing(true)} onPointerDown={(e) => { if (!editing) controls.start(e); }} className={`min-w-0 flex-1 truncate py-1.5 pl-1 text-left text-[13px] ${l.visible ? '' : 'text-[#9AA0A8]'} ${FOCUS}`}>{l.name}</button>}
      <span className="hidden gap-0.5 group-hover:flex group-focus-within:flex">
        <button type="button" aria-label={`Duplicate ${l.name}`} onClick={onDuplicate} className={ICON}><Copy size={13} /></button>
        <button type="button" aria-label={`Delete ${l.name}`} onClick={onDelete} className={ICON}><Trash2 size={13} /></button>
      </span>
      <button type="button" aria-label={l.locked ? `Unlock ${l.name}` : `Lock ${l.name}`} onClick={() => onToggle('locked')} className={`${ICON} ${l.locked ? '' : 'hidden group-hover:grid group-focus-within:grid'}`}>{l.locked ? <Lock size={13} /> : <Unlock size={13} />}</button>
      <button type="button" aria-label={l.visible ? `Hide ${l.name}` : `Show ${l.name}`} onClick={() => onToggle('visible')} className={ICON}>{l.visible ? <Eye size={14} /> : <EyeOff size={14} />}</button>
    </Reorder.Item>
  );
}

export function LayerList({ layers, selected, onSelect, onAdd, onToggle, onRename, onReorder, onReorderEnd, onDuplicate, onDelete, onMenu }: {
  onMenu: (id: string, x: number, y: number) => void; layers: Layer[]; selected: string | null; onSelect: (id: string) => void; onAdd: () => void;
  onToggle: (id: string, key: 'visible' | 'locked') => void; onRename: (id: string, name: string) => void;
  onReorder: (bottomToTop: Layer[]) => void; onReorderEnd: () => void; onDuplicate: (id: string) => void; onDelete: (id: string) => void;
}) {
  // Shown top layer first, like OBS and Figma; stored bottom to top.
  const shown = [...layers].reverse();
  return (
    <section aria-label="Sources">
      <div className="mb-2 flex items-center gap-1">
        <h3 className="flex-1 text-[13px] font-semibold">Sources</h3>
        <button type="button" onClick={onAdd} aria-label="Add a source" title="Add a source" className={ICON}><Plus size={15} /></button>
      </div>
      {shown.length === 0 && <button type="button" onClick={onAdd} className={`w-full rounded-[10px] border-[1.5px] border-dashed border-[#C9CDD2] p-3 text-[13px] text-[#4A4E55] hover:border-black ${FOCUS}`}>This scene is empty. Add a webcam, your screen, an image or text.</button>}
      <Reorder.Group axis="y" values={shown} onReorder={(next) => onReorder([...next].reverse())} className="space-y-0.5">
        {shown.map((l) => (
          <LayerRow key={l.id} l={l} selected={l.id === selected} onSelect={() => onSelect(l.id)} onToggle={(k) => onToggle(l.id, k)} onRename={(n) => onRename(l.id, n)}
            onDuplicate={() => onDuplicate(l.id)} onDelete={() => onDelete(l.id)} onDragEnd={onReorderEnd} onMenu={(x, y) => onMenu(l.id, x, y)} />
        ))}
      </Reorder.Group>
    </section>
  );
}
