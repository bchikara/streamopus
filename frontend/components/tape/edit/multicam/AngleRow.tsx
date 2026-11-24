'use client';

import { useRef, type PointerEvent } from 'react';
import { angleBounds, angleSections, anglesOf, EVERYONE, isMulticam, moveAngle, type AngleSection } from '@/lib/edit/angles';
import { pieces } from '@/lib/edit/anchor';
import { editedToSource, FRAME_SEC, rangesOf, type SourceRange } from '@/lib/edit/doc';
import { timecode } from '@/lib/edit/timeline';
import type { Editor } from '../editor';
import { PAD_X, ROW_H } from '../timeline/geometry';

/**
 * The Camera row: one block per shot, as Final Cut shows multicam switches as through edits on the
 * clip and Premiere as cuts in the multicam clip. Drag a block's left edge to move that switch (a roll
 * edit: the shot before gets longer, sync never changes), click to pick it (then Option+1-9 changes
 * its camera, Delete removes the switch and the shot before runs on). Blocks sit in EDITED time and
 * are stored against the take, so a cut inside a shot shortens it and a reorder carries it along.
 * Shown only when a source of the edit is multicam.
 */

const FOCUS_IN = 'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-black';
const BLOCK = `absolute flex select-none items-center gap-1 overflow-hidden rounded-[6px] border-[1.5px] border-black px-1.5 text-[11px] font-medium leading-none ${FOCUS_IN}`;
const EDGE = `absolute inset-y-0 left-0 z-[7] w-[8px] cursor-ew-resize touch-none ${FOCUS_IN}`;

/** 1 when the edit plays a multicam source (the row is shown), else 0. */
export const angleRows = (editor: Editor): number => ([editor.sources.main, ...editor.sources.added.values()].some((s) => isMulticam(s)) ? 1 : 0);

type Grab = { id: string; x0: number; from: number; range: SourceRange; moved: boolean };

function useEdgeDrag(editor: Editor, pps: number) {
  const grab = useRef<Grab | null>(null);
  const { store } = editor;
  const down = (e: PointerEvent<HTMLElement>, id: string, from: number, range: SourceRange) => {
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    grab.current = { id, x0: e.clientX, from, range, moved: false };
  };
  const move = (e: PointerEvent<HTMLElement>) => {
    const g = grab.current;
    if (!g) return;
    if (Math.abs(e.clientX - g.x0) > 3) g.moved = true;
    if (!g.moved) return;
    const base = store.base();
    const at = editedToSource(base, Math.max(0, g.from + (e.clientX - g.x0) / pps));
    store.preview(moveAngle(base, g.id, at, g.range.at, g.range.end) ?? base);
  };
  const up = () => {
    const g = grab.current;
    grab.current = null;
    if (g?.moved) store.settle('Moved a camera switch');
  };
  return { down, move, up };
}

export function AngleRow({ editor, pps, top, from, to }: { editor: Editor; pps: number; top: number; from: number; to: number }) {
  const { store, selection, select, source } = editor;
  const doc = store.doc;
  const drag = useEdgeDrag(editor, pps);
  const people = [editor.sources.main, ...editor.sources.added.values()].flatMap((x) => x.people);
  const angles = anglesOf(people, doc);
  const nameOf = (s: AngleSection) => (s.cam === EVERYONE ? 'Layout' : angles.find((a) => a.cam === s.cam)?.label ?? 'Layout');
  return (
    <>
      {rangesOf(doc, source.duration).flatMap((range) => angleSections(doc, range.at, range.end).flatMap((s, i) => pieces(doc, s.start, s.end).map((p, k) => {
        const x = PAD_X + p.from * pps;
        const w = (p.to - p.from) * pps;
        if (x + w < from || x > to) return null;
        const on = s.id !== null && selection?.kind === 'angle' && selection.id === s.id;
        const id = s.id;
        const edge = id && k === 0 && Math.abs(editedToSource(doc, p.from) - s.start) < 0.002 ? angleBounds(doc, id, range.at, range.end) : null;
        const label = `Camera: ${nameOf(s)}, ${timecode(p.from)} to ${timecode(p.to)}`;
        const pick = () => { if (id) select({ kind: 'angle', id }); };
        return (
          <div key={`${range.at}-${s.id ?? 'first'}-${k}`} data-testid="edit-angle-block" data-cam={s.cam} role="button" tabIndex={0} aria-pressed={on} aria-label={label} title={label}
            onClick={pick} onKeyDown={(e) => { if (e.key === 'Enter' && e.target === e.currentTarget) { e.preventDefault(); pick(); } }}
            className={`${BLOCK} ${id ? 'cursor-pointer' : ''} ${on ? 'bg-[#C7F000]' : s.cam === EVERYONE ? 'bg-white' : i % 2 ? 'bg-[#EAF0FF]' : 'bg-[#DDE6FF]'}`}
            style={{ left: x, width: Math.max(3, w - 1), top, height: ROW_H }}>
            {w > 44 && <span className="truncate pl-1">{nameOf(s)}</span>}
            {edge && id && (
              <span data-testid="edit-angle-edge" role="slider" tabIndex={0} aria-orientation="horizontal" aria-label={`Switch to ${nameOf(s)}`} aria-valuemin={edge.min} aria-valuemax={edge.max} aria-valuenow={s.start} aria-valuetext={`${timecode(s.start, true)} in the take`}
                onPointerDown={(e) => drag.down(e, id, p.from, range)} onPointerMove={drag.move} onPointerUp={drag.up} onClick={(e) => e.stopPropagation()}
                onKeyDown={(e) => {
                  if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
                  e.preventDefault(); e.stopPropagation();
                  const next = moveAngle(doc, id, s.start + (e.key === 'ArrowLeft' ? -1 : 1) * (e.shiftKey ? 1 : FRAME_SEC), range.at, range.end);
                  if (next) store.commit(next, 'Moved a camera switch');
                }}
                className={EDGE}><span className="absolute inset-y-[4px] left-[1px] w-[3px] rounded-full bg-black" /></span>
            )}
          </div>
        );
      })))}
    </>
  );
}
