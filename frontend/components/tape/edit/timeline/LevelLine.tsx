'use client';

import { useRef, type KeyboardEvent, type PointerEvent as ReactPointerEvent } from 'react';
import type { EditDoc } from '@/lib/edit/doc';
import { levelDb } from '@/lib/edit/clipGain';
import type { KeyView } from '@/lib/edit/volumeKeys';
import type { Editor } from '../editor';

/**
 * The volume line of a clip or a sound row, with its points (rubber-band automation).
 *
 * iMovie's pattern (Option-click the volume line adds a point at the line's level; drag a point up
 * or down, or along; the line between points is straight), with Premiere's and Logic's habit of
 * showing the line only where it matters: on the selected item, or on any item whose level moves.
 * A point is removed by double-clicking it or pressing Delete on it; Up and Down nudge it by 1 dB,
 * Left and Right move it by a tenth of a second. The line is drawn 0% at the bottom, 200% at the top.
 * Pointer gestures are `data-role="button"`, so the timeline's own drags leave them alone.
 */

export interface LevelOps {
  /** The line's level `offset` seconds into the item. */ line: (offset: number) => number;
  points: KeyView[];
  add: (doc: EditDoc, offset: number) => { doc: EditDoc; index: number } | null;
  move: (doc: EditDoc, index: number, offset: number, level: number) => EditDoc | null;
  remove: (doc: EditDoc, index: number) => EditDoc | null;
}

const FOCUS_IN = 'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-black';
const yOf = (level: number, h: number) => (1 - Math.min(2, Math.max(0, level)) / 2) * h;
const levelOf = (y: number, h: number) => Math.min(2, Math.max(0, (1 - y / h) * 2));
const pct = (v: number) => `${Math.round(v * 100)}%`;
const dbText = (v: number) => (v <= 0 ? 'silent' : `${levelDb(v) >= 0 ? '+' : ''}${levelDb(v).toFixed(1)} dB`);

export function LevelLine({ editor, ops, name, length, width, height, top, shown }: {
  editor: Editor; ops: LevelOps; name: string; /** seconds */ length: number; /** px */ width: number; height: number; top: number;
  /** Draw it (selected, or its level moves); points always show when there are some. */ shown: boolean;
}) {
  const { store } = editor;
  const box = useRef<SVGSVGElement>(null);
  const drag = useRef<{ base: EditDoc; index: number; moved: boolean; label: string } | null>(null);
  if (width < 24 || height < 10 || length <= 0 || (!shown && ops.points.length === 0)) return null;
  const pps = width / length;
  const steps = Math.max(2, Math.min(200, Math.round(width / 6)));
  const d = Array.from({ length: steps + 1 }, (_, i) => { const x = (i / steps) * width; return `${i ? 'L' : 'M'}${x.toFixed(1)} ${yOf(ops.line(x / pps), height).toFixed(1)}`; }).join('');

  const at = (e: PointerEvent | ReactPointerEvent) => {
    const r = box.current?.getBoundingClientRect();
    return r ? { offset: Math.min(length, Math.max(0, (e.clientX - r.left) / pps)), level: levelOf(e.clientY - r.top, height) } : null;
  };
  const move = (e: PointerEvent) => {
    const g = drag.current;
    const p = at(e);
    if (!g || !p) return;
    const next = ops.move(g.base, g.index, p.offset, p.level);
    if (next) { g.moved = true; store.preview(next); }
  };
  const end = () => {
    const g = drag.current;
    drag.current = null;
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', end);
    window.removeEventListener('pointercancel', end);
    if (g) store.settle(g.label);
  };
  const grab = (base: EditDoc, index: number, label: string) => {
    drag.current = { base, index, moved: false, label };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', end);
    window.addEventListener('pointercancel', end);
  };
  const onLine = (e: ReactPointerEvent) => {
    if (!e.altKey || e.button !== 0) return;
    e.stopPropagation();
    e.preventDefault();
    const p = at(e);
    const added = p && ops.add(store.base(), p.offset);
    if (!added) return;
    // Added where clicked and held: the drag that follows moves it (iMovie adds and drags in one gesture).
    store.preview(added.doc);
    grab(added.doc, added.index, `Added a volume point to ${name}`);
  };
  const onPoint = (e: ReactPointerEvent, index: number) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    e.preventDefault();
    if (e.altKey) { const next = ops.remove(store.base(), index); if (next) store.commit(next, `Removed a volume point of ${name}`); return; }
    grab(store.base(), index, `Moved a volume point of ${name}`);
  };
  const keys = (e: KeyboardEvent, k: KeyView) => {
    const doc = store.doc;
    let next: EditDoc | null = null;
    if (e.key === 'Delete' || e.key === 'Backspace') next = ops.remove(doc, k.index);
    else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') next = ops.move(doc, k.index, k.offset, Math.max(0.001, k.level) * 10 ** ((e.key === 'ArrowUp' ? 1 : -1) / 20));
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') next = ops.move(doc, k.index, k.offset + (e.key === 'ArrowRight' ? 0.1 : -0.1), k.level);
    else return;
    e.preventDefault();
    e.stopPropagation();
    if (next) store.commit(next, e.key === 'Delete' || e.key === 'Backspace' ? `Removed a volume point of ${name}` : `Moved a volume point of ${name}`);
  };
  return (
    <svg ref={box} data-testid="edit-level-line" width={width} height={height} className="pointer-events-none absolute left-0 z-[5] overflow-visible" style={{ top }}>
      <path d={d} fill="none" stroke="#000" strokeWidth={1.25} strokeOpacity={0.85} />
      <path d={d} data-role="button" data-level-line fill="none" stroke="transparent" strokeWidth={10} className="pointer-events-auto cursor-copy" onPointerDown={onLine}>
        <title>{`${name}: ${pct(ops.line(0))}. Alt-click (Option-click) the line to add a volume point`}</title>
      </path>
      {ops.points.map((k) => (
        <circle key={k.index} data-role="button" data-testid="edit-level-point" role="slider" tabIndex={0} aria-label={`Volume point of ${name} at ${k.offset.toFixed(1)} s`}
          aria-valuemin={0} aria-valuemax={200} aria-valuenow={Math.round(k.level * 100)} aria-valuetext={`${pct(k.level)} (${dbText(k.level)})`}
          cx={k.offset * pps} cy={yOf(k.level, height)} r={4.5} fill="#C7F000" stroke="#000" strokeWidth={1.5}
          className={`pointer-events-auto cursor-grab active:cursor-grabbing ${FOCUS_IN}`}
          onPointerDown={(e) => onPoint(e, k.index)} onKeyDown={(e) => keys(e, k)}
          onDoubleClick={(e) => { e.stopPropagation(); const next = ops.remove(store.doc, k.index); if (next) store.commit(next, `Removed a volume point of ${name}`); }}>
          <title>{`${pct(k.level)} (${dbText(k.level)}). Drag to change; double-click or Alt-click to remove`}</title>
        </circle>
      ))}
    </svg>
  );
}
