'use client';

import { SquareDashed } from 'lucide-react';
import { SEGMENT, SEGMENTED } from '@/components/tape/ui';
import { Switch } from '@/components/tape/settings/parts';
import { DEFAULT_MASK, DEFAULT_RADIUS, MASK_LIMITS, cleanMask, type MaskShape, type ShapeMask } from '@/lib/edit/shapeMask';
import { SliderRow, TOOL_BTN, percent } from '../picture/controls';

/**
 * The mask settings of a picture or an added layer (shapeMask.ts).
 *
 * Pattern (design-inspiration): CapCut's Mask tab is one row of shapes, then Feather and Round corners sliders and
 * an Invert button, with the position and size dragged on the viewer; DaVinci Resolve's Power Windows and
 * Premiere's effect masks do the same (shape, soft edge, invert in the panel; geometry on the picture). So: one
 * row of shapes (Off first), the soft edge and corner sliders under it, Invert as a switch, and one button that
 * shows the shape's handles on the preview. Freehand (Bezier) masks are left out on purpose. Every change is one
 * undo step and saves itself.
 */

const SHAPES: Array<{ id: MaskShape | 'off'; label: string }> = [
  { id: 'off', label: 'Off' }, { id: 'rect', label: 'Rectangle' }, { id: 'rounded', label: 'Rounded' }, { id: 'ellipse', label: 'Ellipse' },
];

export interface MaskEdit {
  mask: ShapeMask | undefined;
  /** One undo step. */ set: (next: ShapeMask | undefined, label: string) => void;
  /** Shown at once while a slider moves; `settle` makes it one undo step. */ preview: (next: ShapeMask) => void;
  settle: (label: string) => void;
  /** The handles are on the preview. */ editing: boolean;
  onEdit: (on: boolean) => void;
  name: string;
}

export function MaskControls({ mask, set, preview, settle, editing, onEdit, name }: MaskEdit) {
  const choose = (id: MaskShape | 'off') => {
    if (id === 'off') { onEdit(false); set(undefined, `${name}: mask off`); return; }
    const next = cleanMask({ ...(mask ?? DEFAULT_MASK), shape: id, radius: mask?.radius ?? DEFAULT_RADIUS });
    set(next, `${name}: ${SHAPES.find((s) => s.id === id)?.label.toLowerCase()} mask`);
    if (!mask) onEdit(true);
  };
  return (
    <div className="space-y-2.5" data-testid="mask-controls" data-shape={mask?.shape ?? 'off'}>
      <div role="radiogroup" aria-label="Mask shape" className={`${SEGMENTED} flex-wrap`} data-testid="mask-shape-choice">
        {SHAPES.map((s) => <button key={s.id} type="button" role="radio" aria-checked={(mask?.shape ?? 'off') === s.id} className={`${SEGMENT} !px-2.5 !py-1 !text-[12px]`} onClick={() => choose(s.id)}>{s.label}</button>)}
      </div>
      {mask && (
        <>
          <SliderRow label="Feather" value={mask.feather} min={MASK_LIMITS.feather[0]} max={MASK_LIMITS.feather[1]} step={0.01} show={percent} testId="mask-feather"
            onChange={(v) => preview({ ...mask, feather: v })} onDone={() => settle(`${name}: mask feather`)} onReset={() => set({ ...mask, feather: 0 }, `${name}: mask feather`)} />
          {mask.shape === 'rounded' && (
            <SliderRow label="Corners" value={mask.radius ?? DEFAULT_RADIUS} min={MASK_LIMITS.radius[0]} max={MASK_LIMITS.radius[1]} step={0.01} show={percent} testId="mask-radius"
              onChange={(v) => preview({ ...mask, radius: v })} onDone={() => settle(`${name}: mask corners`)} onReset={() => set({ ...mask, radius: DEFAULT_RADIUS }, `${name}: mask corners`)} />
          )}
          <div className="flex items-center justify-between gap-2 text-[12px] text-[#4A4E55]">
            <span>Invert (keep the outside)</span>
            <Switch label="Invert mask" on={mask.invert === true} onChange={(on) => set({ ...mask, invert: on || undefined }, `${name}: mask ${on ? 'inverted' : 'not inverted'}`)} />
          </div>
          <button type="button" className={TOOL_BTN} aria-pressed={editing} data-testid="mask-edit" onClick={() => onEdit(!editing)}>
            <SquareDashed size={14} aria-hidden />{editing ? 'Done placing' : 'Place on the preview'}
          </button>
          {editing && <p className="text-[12px] text-[#4A4E55]">Drag the shape to move it, a corner to size it. Shift keeps its proportions.</p>}
        </>
      )}
    </div>
  );
}
