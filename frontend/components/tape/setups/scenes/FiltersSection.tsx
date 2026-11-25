'use client';

import { useState } from 'react';
import { Reorder, useDragControls } from 'framer-motion';
import { Eye, EyeOff, GripVertical, Plus, Trash2 } from 'lucide-react';
import { newId, type Filter, type FilterType, type Layer } from '@/lib/stage/scene';
import { FIELD, LABEL, type Edit } from './SourceFields';
import { useFocusScope } from '@/lib/a11y/useFocusScope';
import { rovingKeyDown } from '@/lib/a11y/roving';

/**
 * Filters on a source, as OBS does them: add from a list, each one can be
 * switched off with the eye, dragged to change the order, or removed. They
 * render the same in the editor and in the stream (components/stage/filters.tsx).
 */

const FOCUS = 'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-black';
const ICON = `grid h-7 w-7 shrink-0 place-items-center rounded-[8px] text-[#6B6F76] hover:bg-[#F1F2F4] hover:text-black ${FOCUS}`;

export const FILTER_KINDS: Array<{ type: FilterType; label: string; make: () => Filter }> = [
  { type: 'chroma', label: 'Chroma key (green screen)', make: () => ({ id: newId(), type: 'chroma', on: true, key: 'green', strength: 4 }) },
  { type: 'color', label: 'Colour correction', make: () => ({ id: newId(), type: 'color', on: true, brightness: 0, contrast: 0, saturation: 0, hue: 0 }) },
  { type: 'mask', label: 'Mask (circle or rounded)', make: () => ({ id: newId(), type: 'mask', on: true, shape: 'circle' }) },
  { type: 'shadow', label: 'Drop shadow', make: () => ({ id: newId(), type: 'shadow', on: true, size: 16, color: '#000000aa' }) },
  { type: 'blur', label: 'Blur', make: () => ({ id: newId(), type: 'blur', on: true, amount: 6 }) },
];
const NAME: Record<FilterType, string> = { chroma: 'Chroma key', color: 'Colour correction', mask: 'Mask', shadow: 'Drop shadow', blur: 'Blur' };


function Slider({ label, value, min, max, step, onPreview, onCommit, show }: { label: string; value: number; min: number; max: number; step: number; onPreview: (v: number) => void; onCommit: () => void; show?: (v: number) => string }) {
  return (
    <label className={`${LABEL} block`}>
      <span className="flex justify-between"><span>{label}</span><span className="tabular-nums text-black">{show ? show(value) : value}</span></span>
      <input type="range" min={min} max={max} step={step} value={value} aria-valuetext={show ? show(value) : String(value)} onChange={(e) => onPreview(Number(e.target.value))} onPointerUp={onCommit} onKeyUp={onCommit} onDoubleClick={() => { onPreview(min < 0 ? 0 : min); onCommit(); }} className="mt-1 h-1 w-full cursor-pointer appearance-none rounded-full bg-[#D5D8DC] [&::-webkit-slider-thumb]:h-3 [&::-webkit-slider-thumb]:w-3 [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:bg-black" />
    </label>
  );
}

const pct = (v: number) => `${v > 0 ? '+' : ''}${Math.round(v * 100)}%`;

function FilterBody({ f, set, done }: { f: Filter; set: (p: Partial<Filter>) => void; done: () => void }) {
  switch (f.type) {
    case 'chroma': return (
      <>
        <label className={LABEL}>Key colour<select value={f.key} onChange={(e) => { set({ key: e.target.value as 'green' | 'blue' }); done(); }} className={`${FIELD} mt-0.5`}><option value="green">Green</option><option value="blue">Blue</option></select></label>
        <Slider label="Strength" value={f.strength} min={1} max={10} step={0.5} onPreview={(v) => set({ strength: v })} onCommit={done} />
      </>
    );
    case 'color': return (
      <>
        <Slider label="Brightness" value={f.brightness} min={-1} max={1} step={0.02} show={pct} onPreview={(v) => set({ brightness: v })} onCommit={done} />
        <Slider label="Contrast" value={f.contrast} min={-1} max={1} step={0.02} show={pct} onPreview={(v) => set({ contrast: v })} onCommit={done} />
        <Slider label="Saturation" value={f.saturation} min={-1} max={1} step={0.02} show={pct} onPreview={(v) => set({ saturation: v })} onCommit={done} />
        <Slider label="Hue" value={f.hue} min={-180} max={180} step={1} show={(v) => `${v}°`} onPreview={(v) => set({ hue: v })} onCommit={done} />
      </>
    );
    case 'mask': return <label className={LABEL}>Shape<select value={f.shape} onChange={(e) => { set({ shape: e.target.value as 'circle' | 'rounded' | 'pill' | 'hexagon' | 'diamond' }); done(); }} className={`${FIELD} mt-0.5`}><option value="circle">Circle</option><option value="rounded">Rounded rectangle</option><option value="pill">Pill</option><option value="hexagon">Hexagon</option><option value="diamond">Diamond</option></select></label>;
    case 'shadow': return (
      <>
        <Slider label="Size" value={f.size} min={0} max={60} step={1} onPreview={(v) => set({ size: v })} onCommit={done} />
        <label className={LABEL}>Colour<input type="color" value={f.color.slice(0, 7)} onChange={(e) => { set({ color: `${e.target.value}aa` }); done(); }} className="mt-0.5 h-8 w-full rounded-[8px]" /></label>
      </>
    );
    case 'blur': return <Slider label="Amount" value={f.amount} min={0} max={40} step={1} onPreview={(v) => set({ amount: v })} onCommit={done} />;
  }
}

function Row({ f, update, remove, done, onDragEnd }: { f: Filter; update: (p: Partial<Filter>) => void; remove: () => void; done: () => void; onDragEnd: () => void }) {
  const controls = useDragControls();
  return (
    <Reorder.Item value={f.id} dragListener={false} dragControls={controls} onDragEnd={onDragEnd} className="list-none rounded-[10px] border border-[#E3E5E8] bg-white">
      <div className="flex items-center gap-1 px-1.5 py-1">
        <span onPointerDown={(e) => controls.start(e)} aria-hidden className="grid h-7 w-5 cursor-grab touch-none place-items-center text-[#6B6F76]"><GripVertical size={14} aria-hidden /></span>
        <span className={`flex-1 text-[13px] font-medium ${f.on ? '' : 'text-[#6B6F76]'}`}>{NAME[f.type]}</span>
        <button type="button" aria-label={f.on ? `Turn off ${NAME[f.type]}` : `Turn on ${NAME[f.type]}`} onClick={() => { update({ on: !f.on }); done(); }} className={ICON}>{f.on ? <Eye size={14} aria-hidden /> : <EyeOff size={14} aria-hidden />}</button>
        <button type="button" aria-label={`Remove ${NAME[f.type]}`} onClick={remove} className={ICON}><Trash2 size={14} aria-hidden /></button>
      </div>
      {f.on && <div className="space-y-2 border-t border-[#F1F2F4] px-3 py-2.5"><FilterBody f={f} set={update} done={done} /></div>}
    </Reorder.Item>
  );
}

export function FiltersSection({ layer, preview, commit }: { layer: Layer; preview: Edit; commit: Edit }) {
  const [open, setOpen] = useState(false);
  const list = layer.filters ?? [];
  // Focus moves into the list, arrows move, Escape or Tab-out closes, focus returns to Add filter.
  const menu = useFocusScope<HTMLUListElement>(open, () => setOpen(false), { trap: false });
  const write = (next: Filter[], final: boolean) => (final ? commit({ filters: next }) : preview({ filters: next }));
  return (
    <div className="space-y-2">
      {list.length === 0 && <p className="text-[12px] text-[#6B6F76]">No filters. Add a green-screen key, colour correction, a circle mask, a shadow or blur.</p>}
      <Reorder.Group axis="y" values={list.map((f) => f.id)} onReorder={(ids) => write(ids.map((id) => list.find((f) => f.id === id)!), false)} className="space-y-1.5">
        {list.map((f, i) => (
          <Row key={f.id} f={f} onDragEnd={() => commit({})} done={() => commit({})}
            update={(p) => write(list.map((f, j) => (j === i ? ({ ...f, ...p } as Filter) : f)), false)}
            remove={() => write(list.filter((_, j) => j !== i), true)} />
        ))}
      </Reorder.Group>
      <div className="relative">
        <button type="button" onClick={() => setOpen((v) => !v)} aria-haspopup="menu" aria-expanded={open} className={`flex w-full items-center justify-center gap-1.5 rounded-full border-[1.5px] border-dashed border-[#9AA0A8] py-1.5 text-[13px] font-medium hover:border-black ${FOCUS}`}><Plus size={14} aria-hidden /> Add filter</button>
        {open && (
          <ul ref={menu} role="menu" aria-label="Add filter" onKeyDown={(e) => rovingKeyDown(e, '[role="menuitem"]', { orientation: 'vertical' })} className="absolute left-0 right-0 z-20 mt-1 rounded-[12px] border-2 border-black bg-white p-1 shadow-[0_4px_0_0_#000]">
            {FILTER_KINDS.map((k) => <li key={k.type} role="none"><button type="button" role="menuitem" onClick={() => { write([...list, k.make()], true); setOpen(false); }} className="w-full rounded-[8px] px-2.5 py-1.5 text-left text-[13px] hover:bg-[#F1F2F4] focus-visible:bg-[#F1F2F4] focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-black">{k.label}</button></li>)}
          </ul>
        )}
      </div>
    </div>
  );
}
