'use client';

import { useState } from 'react';
import { Reorder, useDragControls } from 'framer-motion';
import { Copy, Eye, EyeOff, GripVertical, LayoutTemplate, Lock, Pencil, Plus, Settings2, Trash2, Unlock } from 'lucide-react';
import { SceneRenderer, type StageTile } from '@/components/stage/SceneRenderer';
import { assetUrl } from '@/lib/stage/assets';
import type { Layer, Scene } from '@/lib/stage/scene';
import { kindOf } from './sources';
import { useBrand } from './ColorField';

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

function SceneRow({ s, all, current, only, limited, onPick, onRename, onDuplicate, onDelete, onDragEnd, onSettings }: {
  s: Scene; limited: boolean; all: Scene[]; onSettings: () => void; current: boolean; only: boolean; onPick: () => void; onRename: (n: string) => void; onDuplicate: () => void; onDelete: () => void; onDragEnd: () => void;
}) {
  const brand = useBrand();
  const [editing, setEditing] = useState(false);
  const [confirm, setConfirm] = useState(false);
  return (
    <Reorder.Item value={s} onDragEnd={onDragEnd} className="group relative list-none" whileDrag={{ scale: 1.03, zIndex: 10 }}>
      <div className={`flex cursor-grab items-center gap-1 rounded-[10px] p-1 pr-1.5 active:cursor-grabbing ${current ? 'bg-white shadow-[0_0_0_1.5px_#0A0A0A]' : 'hover:bg-white'}`} onDoubleClick={() => { if (!limited) setEditing(true); }}>
        <button type="button" aria-current={current || undefined} aria-label={s.name} onClick={onPick} className={`flex min-w-0 flex-1 items-center gap-2.5 rounded-[8px] text-left ${FOCUS}`}>
          <span className="pointer-events-none w-[72px] shrink-0 overflow-hidden rounded-[6px]" aria-hidden><SceneRenderer tiles={THUMB_TILES} scene={s} mode="edit" asset={assetUrl} scenes={all} brand={brand} /></span>
          {!editing && <span className="min-w-0 flex-1 truncate text-[13px] font-medium">{s.name}</span>}
          {!editing && s.hotkey && <kbd className="rounded-[4px] border border-[#D5D8DC] px-1 font-sans text-[11px] text-[#6B6F76]" title="Hotkey">{s.hotkey}</kbd>}
        </button>
        {editing && <Rename value={s.name} className="min-w-0 flex-1 text-[13px] font-medium" onDone={(n) => { setEditing(false); onRename(n); }} />}
        {!limited && <span className="hidden gap-0.5 group-hover:flex group-focus-within:flex">
          <button type="button" aria-label={`Settings for ${s.name}`} title="Scene settings: transition, hotkey, save as preset" onClick={onSettings} className={ICON}><Settings2 size={13} aria-hidden /></button>
          <button type="button" aria-label={`Rename ${s.name}`} onClick={() => setEditing(true)} className={ICON}><Pencil size={13} aria-hidden /></button>
          <button type="button" aria-label={`Duplicate ${s.name}`} onClick={onDuplicate} className={ICON}><Copy size={13} aria-hidden /></button>
          <button type="button" aria-label={`Delete ${s.name}`} disabled={only} onClick={() => setConfirm(true)} className={ICON}><Trash2 size={13} aria-hidden /></button>
        </span>}
      </div>
      {confirm && (
        <div role="alertdialog" aria-label={`Delete ${s.name}?`} className="mt-1 flex items-center gap-1.5 rounded-[10px] border border-[#E3E5E8] bg-white px-2 py-1.5 text-[12px]" onPointerDown={(e) => e.stopPropagation()}>
          <span className="flex-1">Delete <b>{s.name}</b>? Undo brings it back.</span>
          <button type="button" autoFocus onClick={() => { setConfirm(false); onDelete(); }} className={`rounded-full bg-[#C42A14] px-2.5 py-1 font-semibold text-white ${FOCUS}`}>Delete</button>
          <button type="button" onClick={() => setConfirm(false)} className={`rounded-full px-2 py-1 hover:bg-[#F1F2F4] ${FOCUS}`}>Keep</button>
        </div>
      )}
    </Reorder.Item>
  );
}

export function SceneList({ limited = false, scenes, current, onPick, onAdd, onTemplates, onRename, onReorder, onReorderEnd, onDuplicate, onDelete, onSettings }: {
  onSettings: (id: string) => void;
  /** A producer who may only arrange and reword: no new, copied, removed, renamed or reset scenes (lib/stage/producerLimits.ts). */
  limited?: boolean;
  scenes: Scene[]; current: string; onPick: (id: string) => void; onAdd: () => void; onTemplates: () => void; onRename: (id: string, name: string) => void;
  onReorder: (next: Scene[]) => void; onReorderEnd: () => void; onDuplicate: (id: string) => void; onDelete: (id: string) => void;
}) {
  return (
    <section aria-label="Scenes">
      <div className="mb-2 flex items-center gap-1">
        <h3 className="flex-1 text-[13px] font-semibold">Scenes</h3>
        {!limited && <button type="button" onClick={onTemplates} aria-label="Add scenes from a template" title="Add scenes from a template" className={ICON}><LayoutTemplate size={15} aria-hidden /></button>}
        {!limited && <button type="button" onClick={onAdd} aria-label="Add a blank scene" title="Add a blank scene" className={ICON}><Plus size={15} aria-hidden /></button>}
      </div>
      <Reorder.Group axis="y" values={scenes} onReorder={onReorder} className="space-y-1">
        {scenes.map((s) => (
          <SceneRow key={s.id} s={s} limited={limited} all={scenes} current={s.id === current} only={scenes.length === 1} onPick={() => onPick(s.id)} onRename={(n) => onRename(s.id, n)} onDuplicate={() => onDuplicate(s.id)} onDelete={() => onDelete(s.id)} onDragEnd={onReorderEnd} onSettings={() => onSettings(s.id)} />
        ))}
      </Reorder.Group>
    </section>
  );
}

function LayerRow({ l, selected, limited, onSelect, onToggle, onRename, onDuplicate, onDelete, onDragEnd, onMenu }: {
  l: Layer; selected: boolean; limited: boolean; onSelect: (e: { shiftKey: boolean; metaKey: boolean; ctrlKey: boolean } | null) => void; onMenu: (x: number, y: number) => void; onToggle: (k: 'visible' | 'locked') => void; onRename: (n: string) => void;
  onDuplicate: () => void; onDelete: () => void; onDragEnd: () => void;
}) {
  const controls = useDragControls();
  const [editing, setEditing] = useState(false);
  const { Icon } = kindOf(l);
  return (
    <Reorder.Item value={l} dragListener={false} dragControls={controls} onDragEnd={onDragEnd} onContextMenu={(e: React.MouseEvent) => { e.preventDefault(); if (!selected) onSelect(null); onMenu(e.clientX, e.clientY); }} whileDrag={{ scale: 1.02, zIndex: 10, boxShadow: '0 8px 24px rgba(0,0,0,0.12)' }}
      className={`group flex list-none items-center gap-1 rounded-[10px] pr-1 ${selected ? 'bg-white shadow-[0_0_0_1.5px_#0A0A0A]' : 'hover:bg-white'}`}>
      <span onPointerDown={(e) => controls.start(e)} aria-hidden className="grid h-8 w-5 shrink-0 cursor-grab touch-none place-items-center text-[#6B6F76] active:cursor-grabbing"><GripVertical size={14} aria-hidden /></span>
      <span className={`grid h-6 w-6 shrink-0 place-items-center rounded-[6px] ${selected ? 'bg-[#C7F000]' : 'bg-[#E7E9EC]'}`}><Icon size={13} aria-hidden /></span>
      {editing ? <Rename value={l.name} className="min-w-0 flex-1 py-1 text-[13px]" onDone={(n) => { setEditing(false); onRename(n); }} />
        : <button type="button" onClick={(e) => onSelect(e)} onDoubleClick={() => { if (!limited) setEditing(true); }} onPointerDown={(e) => { if (!editing) controls.start(e); }} className={`min-w-0 flex-1 truncate py-1.5 pl-1 text-left text-[13px] ${l.visible ? '' : 'text-[#6B6F76]'} ${FOCUS}`}>{l.name}</button>}
      {/* A show pack layer the creator moved: Figma marks an overridden property the same quiet way. */}
      {l.pack?.edited && !editing && <span title="Moved from the pack's place. Pack updates leave it." className="shrink-0 rounded-full bg-[#F6F7F8] px-1.5 py-0.5 text-[11px] font-medium text-[#4A4E55] ring-1 ring-[#E3E5E8]">edited</span>}
      {!limited && (
        <>
          <span className="hidden gap-0.5 group-hover:flex group-focus-within:flex">
            <button type="button" aria-label={`Duplicate ${l.name}`} onClick={onDuplicate} className={ICON}><Copy size={13} aria-hidden /></button>
            <button type="button" aria-label={`Delete ${l.name}`} onClick={onDelete} className={ICON}><Trash2 size={13} aria-hidden /></button>
          </span>
          <button type="button" aria-label={l.locked ? `Unlock ${l.name}` : `Lock ${l.name}`} onClick={() => onToggle('locked')} className={`${ICON} ${l.locked ? '' : 'hidden group-hover:grid group-focus-within:grid'}`}>{l.locked ? <Lock size={13} aria-hidden /> : <Unlock size={13} aria-hidden />}</button>
        </>
      )}
      <button type="button" aria-label={l.visible ? `Hide ${l.name}` : `Show ${l.name}`} onClick={() => onToggle('visible')} className={ICON}>{l.visible ? <Eye size={14} aria-hidden /> : <EyeOff size={14} aria-hidden />}</button>
    </Reorder.Item>
  );
}

export function LayerList({ limited = false, layers, selected, onSelect, onAdd, onToggle, onRename, onReorder, onReorderEnd, onDuplicate, onDelete, onMenu }: {
  onMenu: (id: string, x: number, y: number) => void; limited?: boolean; layers: Layer[]; selected: string[]; onSelect: (ids: string[]) => void; onAdd: () => void;
  onToggle: (id: string, key: 'visible' | 'locked') => void; onRename: (id: string, name: string) => void;
  onReorder: (bottomToTop: Layer[]) => void; onReorderEnd: () => void; onDuplicate: (id: string) => void; onDelete: (id: string) => void;
}) {
  // Shown top layer first, like OBS and Figma; stored bottom to top.
  const shown = [...layers].reverse();
  // Click selects one; Cmd/Ctrl-click adds or removes; Shift-click selects the range (Finder, Figma, OBS).
  const choose = (id: string, e: { shiftKey: boolean; metaKey: boolean; ctrlKey: boolean } | null) => {
    if (e && (e.metaKey || e.ctrlKey)) { onSelect(selected.includes(id) ? selected.filter((x) => x !== id) : [...selected, id]); return; }
    if (e?.shiftKey && selected.length) {
      const a = shown.findIndex((l) => l.id === selected[selected.length - 1]), b = shown.findIndex((l) => l.id === id);
      onSelect(shown.slice(Math.min(a, b), Math.max(a, b) + 1).map((l) => l.id));
      return;
    }
    onSelect([id]);
  };
  return (
    <section aria-label="Sources">
      <div className="mb-2 flex items-center gap-1">
        <h3 className="flex-1 text-[13px] font-semibold">Sources</h3>
        {!limited && <button type="button" onClick={onAdd} aria-label="Add a source" title="Add a source" className={ICON}><Plus size={15} aria-hidden /></button>}
      </div>
      {shown.length === 0 && !limited && <button type="button" onClick={onAdd} className={`w-full rounded-[10px] border-[1.5px] border-dashed border-[#C9CDD2] p-3 text-[13px] text-[#4A4E55] hover:border-black ${FOCUS}`}>This scene is empty. Add a webcam, your screen, an image or text.</button>}
      <Reorder.Group axis="y" values={shown} onReorder={(next) => onReorder([...next].reverse())} className="space-y-0.5">
        {shown.map((l) => (
          <LayerRow key={l.id} l={l} limited={limited} selected={selected.includes(l.id)} onSelect={(e) => choose(l.id, e)} onToggle={(k) => onToggle(l.id, k)} onRename={(n) => onRename(l.id, n)}
            onDuplicate={() => onDuplicate(l.id)} onDelete={() => onDelete(l.id)} onDragEnd={onReorderEnd} onMenu={(x, y) => onMenu(l.id, x, y)} />
        ))}
      </Reorder.Group>
    </section>
  );
}
