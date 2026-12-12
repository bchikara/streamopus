'use client';

import { useRef, type KeyboardEvent, type PointerEvent } from 'react';
import type { ShapeMask } from '@/lib/edit/shapeMask';
import { dragMask, type Corner, type Drag } from './dragMask';

/**
 * The mask's shape on the preview, to move and size it by hand: DaVinci Resolve's Power Window and Premiere's
 * effect mask both draw the shape on the viewer with a handle at each corner; dragging inside moves it, a
 * corner resizes it (Shift keeps its proportions), and the soft edge is a slider in the inspector, not a handle.
 * A drag is shown live and is one undo step when released. Arrows nudge it (Shift for more) with the box focused.
 */

const CORNERS: Array<{ c: Corner; style: { left: string; top: string }; cursor: string }> = [
  { c: 'nw', style: { left: '0%', top: '0%' }, cursor: 'nwse-resize' }, { c: 'ne', style: { left: '100%', top: '0%' }, cursor: 'nesw-resize' },
  { c: 'sw', style: { left: '0%', top: '100%' }, cursor: 'nesw-resize' }, { c: 'se', style: { left: '100%', top: '100%' }, cursor: 'nwse-resize' },
];
export function MaskHandles({ mask, onChange, label }: { mask: ShapeMask; onChange: (next: ShapeMask, done: boolean) => void; label: string }) {
  const host = useRef<HTMLDivElement>(null);
  const drag = useRef<Drag | null>(null);
  const start = (kind: Drag['kind']) => (e: PointerEvent<HTMLElement>) => {
    e.stopPropagation();
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { kind, x0: e.clientX, y0: e.clientY, orig: mask, moved: false };
  };
  const move = (e: PointerEvent<HTMLElement>, done = false) => {
    const d = drag.current;
    const box = host.current?.getBoundingClientRect();
    if (!d || !box || box.width <= 0 || box.height <= 0) return;
    e.stopPropagation();
    const next = dragMask(d, (e.clientX - d.x0) / box.width, (e.clientY - d.y0) / box.height, e.shiftKey);
    d.moved = d.moved || next.x !== d.orig.x || next.y !== d.orig.y || next.w !== d.orig.w || next.h !== d.orig.h;
    if (d.moved) onChange(next, done);
    if (done) drag.current = null;
  };
  const key = (e: KeyboardEvent<HTMLDivElement>) => {
    const step = e.shiftKey ? 0.05 : 0.01;
    const by: Record<string, [number, number]> = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
    const d = by[e.key];
    if (!d) return;
    e.preventDefault();
    e.stopPropagation();
    onChange(dragMask({ kind: 'move', orig: mask }, d[0], d[1], false), true);
  };
  const shape = mask.shape === 'ellipse' ? '50%' : mask.shape === 'rounded' ? `${(mask.radius ?? 0.15) * 100}%` : '0';
  return (
    <div ref={host} data-testid="mask-handles" className="absolute inset-0 z-[4]">
      <div role="slider" tabIndex={0} aria-label={`${label}: mask position`} aria-valuetext={`${Math.round(mask.x * 100)}% from the left, ${Math.round(mask.y * 100)}% from the top`}
        data-testid="mask-shape" onKeyDown={key} onPointerDown={start('move')} onPointerMove={(e) => move(e)} onPointerUp={(e) => move(e, true)} onPointerCancel={(e) => move(e, true)}
        className="pointer-events-auto absolute cursor-move touch-none outline-none focus-visible:ring-2 focus-visible:ring-[#C7F000]"
        style={{ left: `${mask.x * 100}%`, top: `${mask.y * 100}%`, width: `${mask.w * 100}%`, height: `${mask.h * 100}%` }}>
        <div className="pointer-events-none absolute inset-0 border-2 border-dashed border-[#C7F000] shadow-[0_0_0_1px_#000]" style={{ borderRadius: shape }} />
        {CORNERS.map(({ c, style, cursor }) => (
          <span key={c} data-testid={`mask-handle-${c}`} onPointerDown={start(c)} onPointerMove={(e) => move(e)} onPointerUp={(e) => move(e, true)} onPointerCancel={(e) => move(e, true)}
            className="absolute h-3 w-3 -translate-x-1/2 -translate-y-1/2 touch-none rounded-full border-2 border-black bg-[#C7F000]" style={{ ...style, cursor }} aria-hidden />
        ))}
      </div>
    </div>
  );
}
