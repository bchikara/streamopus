'use client';

import {
  AlignCenterHorizontal, AlignCenterVertical, AlignEndHorizontal, AlignEndVertical, AlignHorizontalSpaceAround,
  AlignStartHorizontal, AlignStartVertical, AlignVerticalSpaceAround, Copy, Eye, Lock, Trash2,
} from 'lucide-react';
import type { Layer } from '@/lib/stage/scene';
import type { Align } from './useWorkspace';

/** Properties for several sources at once (Figma's multi-selection panel): align, distribute, and shared actions. */

const FOCUS = 'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-black';
const BTN = `grid h-9 place-items-center rounded-[10px] border-[1.5px] border-black bg-white hover:bg-[#F6F7F8] disabled:opacity-30 ${FOCUS}`;
const BTN_TEXT = `flex h-9 items-center justify-center gap-1.5 rounded-[10px] border-[1.5px] border-black bg-white text-[12px] font-medium hover:bg-[#F6F7F8] disabled:opacity-30 ${FOCUS}`;
const ALIGN: Array<{ a: Align; label: string; Icon: typeof Copy }> = [
  { a: 'left', label: 'Align left edges', Icon: AlignStartVertical }, { a: 'hcenter', label: 'Align centres horizontally', Icon: AlignCenterVertical },
  { a: 'right', label: 'Align right edges', Icon: AlignEndVertical }, { a: 'top', label: 'Align top edges', Icon: AlignStartHorizontal },
  { a: 'vcenter', label: 'Align centres vertically', Icon: AlignCenterHorizontal }, { a: 'bottom', label: 'Align bottom edges', Icon: AlignEndHorizontal },
];

export function MultiPanel({ layers, onAlign, onToggle, onDuplicate, onRemove, limited = false }: {
  /** A producer who may only arrange: show or hide stays, lock, duplicate and remove go (lib/stage/producerLimits.ts). */
  limited?: boolean;
  layers: Layer[]; onAlign: (a: Align) => void; onToggle: (k: 'visible' | 'locked') => void; onDuplicate: () => void; onRemove: () => void;
}) {
  return (
    <div>
      <div className="border-b border-[#E3E5E8] px-4 py-3"><p className="text-[14px] font-semibold">{layers.length} sources selected</p><p className="text-[12px] text-[#6B6F76]">{layers.map((l) => l.name).join(', ')}</p></div>
      <section className="space-y-2 border-b border-[#E3E5E8] px-4 py-4">
        <h3 className="text-[12px] font-semibold">Align</h3>
        <div className="grid grid-cols-6 gap-1.5">{ALIGN.map(({ a, label, Icon }) => <button key={a} type="button" onClick={() => onAlign(a)} aria-label={label} title={label} className={BTN}><Icon size={16} aria-hidden /></button>)}</div>
        <h3 className="pt-1 text-[12px] font-semibold">Distribute</h3>
        <div className="grid grid-cols-2 gap-1.5">
          <button type="button" disabled={layers.length < 3} onClick={() => onAlign('hspace')} title="Equal space between, left to right" className={BTN_TEXT}><AlignHorizontalSpaceAround size={16} aria-hidden /> Horizontally</button>
          <button type="button" disabled={layers.length < 3} onClick={() => onAlign('vspace')} title="Equal space between, top to bottom" className={BTN_TEXT}><AlignVerticalSpaceAround size={16} aria-hidden /> Vertically</button>
        </div>
        {layers.length < 3 && <p className="text-[12px] text-[#6B6F76]">Select three or more to distribute.</p>}
      </section>
      <section className="grid grid-cols-2 gap-1.5 px-4 py-4">
        <button type="button" onClick={() => onToggle('visible')} className={BTN_TEXT}><Eye size={15} aria-hidden /> Show or hide</button>
        {!limited && <button type="button" onClick={() => onToggle('locked')} className={BTN_TEXT}><Lock size={15} aria-hidden /> Lock or unlock</button>}
        {!limited && <button type="button" onClick={onDuplicate} className={BTN_TEXT}><Copy size={15} aria-hidden /> Duplicate</button>}
        {!limited && <button type="button" onClick={onRemove} className={`${BTN_TEXT} text-[#C42A14]`}><Trash2 size={15} aria-hidden /> Remove</button>}
      </section>
    </div>
  );
}
