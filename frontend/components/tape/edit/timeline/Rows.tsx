'use client';

import type { KeyboardEvent } from 'react';
import { kindOf } from '@/components/tape/setups/scenes/sources';
import { editedToSource, FRAME_SEC, type EditOverlay } from '@/lib/edit/doc';
import { boundaryBounds, LAYOUT_LABEL, moveBoundary, sectionPieces, sections, type Section } from '@/lib/edit/layouts';
import { laneOf, moveOverlay, overlayPieces, trimOverlay } from '@/lib/edit/overlays';
import { timecode } from '@/lib/edit/timeline';
import type { Editor } from '../editor';
import { LAYOUT_PANEL, pickOverlay } from '../overlays/ops';
import { isPicked, pickWith } from '../selection/ops';
import { PAD_X, ROW_H, RULER_H, rowTop } from './geometry';
import { useRowDrag, type RowGrab } from './useRowDrag';
import { KeyDiamonds } from './KeyDiamonds';
import type { TimelineView } from './useTimelineView';

/**
 * The rows under the clips. Layout: one block per layout section (Riverside's
 * scenes layer, Descript's scene boundaries): click one to change it in the
 * Layout panel, drag where it starts, Delete merges it into the one before.
 * Added: one block per overlay, stacked in lanes when they share a moment
 * (every editor's overlay track): drag to move, drag an end to trim. Blocks
 * sit in EDITED time but are stored against the take, so a cut made earlier
 * slides them along with their content, shortens them, or hides them.
 * Later rows (captions, music) go under these with the same geometry.
 */

const FOCUS_IN = 'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-black';
const BLOCK = `absolute flex select-none items-center gap-1 overflow-hidden rounded-[6px] border-[1.5px] border-black px-1.5 text-[11px] font-medium leading-none ${FOCUS_IN}`;
// Above the playhead (z 6), so an edge can be grabbed while the playhead sits on it (it does right after "from the playhead").
const EDGE = `absolute inset-y-0 z-[7] w-[8px] cursor-ew-resize touch-none ${FOCUS_IN}`;
type Start = (e: React.PointerEvent, grab: RowGrab) => void;

function arrows(e: KeyboardEvent, act: (delta: number) => void): void {
  if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
  e.preventDefault();
  e.stopPropagation();
  act((e.key === 'ArrowLeft' ? -1 : 1) * (e.shiftKey ? 1 : FRAME_SEC));
}

function LayoutRow({ editor, pps, top, start, from, to }: { editor: Editor; pps: number; top: number; start: Start; from: number; to: number }) {
  const { store, source, selection, select, show } = editor;
  const doc = store.doc;
  const all = sections(doc, source.duration);
  const nameOf = (s: Section) => `${LAYOUT_LABEL[s.kind]}${s.focus ? `, ${source.people.find((p) => p.id === s.focus)?.name ?? ''}` : ''}`;
  return (
    <>
      {all.flatMap((s, i) => sectionPieces(doc, s).map((p, k) => {
        const x = PAD_X + p.from * pps;
        const w = (p.to - p.from) * pps;
        if (x + w < from || x > to) return null;
        const on = selection?.kind === 'layout' && selection.id === s.id;
        const bounds = i > 0 && k === 0 && Math.abs(editedToSource(doc, p.from) - s.start) < 0.002 ? boundaryBounds(doc, s.id, source.duration) : null;
        const pick = () => { select({ kind: 'layout', id: s.id }); show(LAYOUT_PANEL); };
        return (
          <div key={`${s.id}-${k}`} data-role="button" data-testid="edit-layout-block" data-layout={s.kind} role="button" tabIndex={0} aria-pressed={on} aria-label={`Layout: ${nameOf(s)}, from ${timecode(p.from)} to ${timecode(p.to)}`} title={nameOf(s)}
            onClick={pick} onKeyDown={(e) => { if (e.key === 'Enter' && e.target === e.currentTarget) { e.preventDefault(); pick(); } }}
            className={`${BLOCK} cursor-pointer ${on ? 'bg-[#C7F000]' : i % 2 ? 'bg-[#F1F2F4]' : 'bg-white'}`} style={{ left: x, width: Math.max(3, w - 1), top, height: ROW_H }}>
            {w > 44 && <span className="truncate pl-1">{nameOf(s)}</span>}
            {bounds && (
              <span data-role="button" data-testid="edit-layout-edge" role="slider" tabIndex={0} aria-orientation="horizontal" aria-label={`Start of the ${LAYOUT_LABEL[s.kind]} section`} aria-valuemin={bounds.min} aria-valuemax={bounds.max} aria-valuenow={s.start} aria-valuetext={`${timecode(s.start, true)} in the take`}
                onPointerDown={(e) => start(e, { kind: 'boundary', id: s.id })} onClick={(e) => e.stopPropagation()}
                onKeyDown={(e) => arrows(e, (d) => { const next = moveBoundary(doc, s.id, s.start + d, source.duration); if (next) store.commit(next, 'Moved a layout change'); })}
                className={`${EDGE} left-0`}><span className="absolute inset-y-[4px] left-[1px] w-[3px] rounded-full bg-black" /></span>
            )}
          </div>
        );
      }))}
    </>
  );
}

function OverlayBlocks({ editor, o, lane, pps, top, start, from, to }: { editor: Editor; o: EditOverlay; lane: number; pps: number; top: number; start: Start; from: number; to: number }) {
  const { store, source, selection } = editor;
  const doc = store.doc;
  const parts = overlayPieces(doc, o);
  const kind = kindOf(o.layer);
  const on = isPicked(selection, 'overlay', o.id);
  const first = parts[0];
  const last = parts[parts.length - 1];
  const edge = (side: 'start' | 'end') => (
    <span data-role="button" data-edge={side} role="slider" tabIndex={0} aria-orientation="horizontal" aria-label={`${side === 'start' ? 'Start' : 'End'} of ${o.layer.name}`} aria-valuemin={0} aria-valuemax={Math.round(editor.player.length * 100) / 100} aria-valuenow={Math.round((side === 'start' ? first.from : last.to) * 100) / 100} aria-valuetext={timecode(side === 'start' ? first.from : last.to, true)}
      onPointerDown={(e) => start(e, { kind: 'trim', id: o.id, edge: side })}
      onKeyDown={(e) => arrows(e, (d) => { const next = trimOverlay(doc, o.id, side, (side === 'start' ? first.from : last.to) + d); if (next) store.commit(next, `Trimmed ${o.layer.name}`); })}
      className={`${EDGE} ${side === 'start' ? 'left-0' : 'right-0'}`} />
  );
  return (
    <>
      {parts.map((p, k) => {
        const x = PAD_X + p.from * pps;
        const w = (p.to - p.from) * pps;
        if (x + w < from || x > to) return null;
        return (
          <div key={`${o.id}-${k}`} data-role="button" data-testid="edit-overlay-block" data-overlay={o.id} role="button" tabIndex={0} aria-pressed={on} aria-label={`${o.layer.name}, ${timecode(p.from)} to ${timecode(p.to)}. Arrow keys move it.`} title={o.layer.name}
            onPointerDown={(e) => start(e, { kind: 'move', id: o.id })}
            onKeyDown={(e) => {
              if (e.target !== e.currentTarget) return;
              if (e.key === 'Enter') { e.preventDefault(); if (!pickWith(editor, { kind: 'overlay', id: o.id }, e)) pickOverlay(editor, o.id, true); }
              arrows(e, (d) => { const next = moveOverlay(doc, o.id, first.from + d, source.duration); if (next) store.commit(next, `Moved ${o.layer.name}`); });
            }}
            className={`${BLOCK} cursor-grab touch-none active:cursor-grabbing ${on ? 'bg-[#C7F000] shadow-[0_0_0_1.5px_#000]' : 'bg-[#E8ECFF]'}`} style={{ left: x, width: Math.max(4, w), top: rowTop(top, lane), height: ROW_H }}>
            {w > 22 && <kind.Icon size={11} aria-hidden className="ml-1 shrink-0" />}
            {w > 56 && <span className="truncate">{o.layer.name}</span>}
            <KeyDiamonds editor={editor} o={o} part={p} pps={pps} />
            {k === 0 && w > 18 && edge('start')}
            {k === parts.length - 1 && w > 18 && edge('end')}
          </div>
        );
      })}
    </>
  );
}

/** How many overlay lanes the edit needs right now. */
export function overlayLanes(editor: Editor) {
  const doc = editor.store.doc;
  return laneOf(doc.overlays.flatMap((o) => overlayPieces(doc, o).map((p) => ({ id: o.id, from: p.from, to: p.to }))));
}

export function Rows({ editor, view, top, height, from, to }: { editor: Editor; view: TimelineView; /** Where the first row starts, px. */ top: number; /** The timeline's full height, for the snap line. */ height: number; from: number; to: number }) {
  const drag = useRowDrag(editor, view);
  const { lanes } = overlayLanes(editor);
  return (
    <>
      <LayoutRow editor={editor} pps={view.pps} top={top} start={drag.start} from={from} to={to} />
      {editor.store.doc.overlays.map((o) => <OverlayBlocks key={o.id} editor={editor} o={o} lane={(lanes.get(o.id) ?? 0) + 1} pps={view.pps} top={top} start={drag.start} from={from} to={to} />)}
      {drag.snapAt !== null && <div aria-hidden className="pointer-events-none absolute z-[5] w-px bg-[#FF3B1F]" style={{ left: PAD_X + drag.snapAt * view.pps, top: RULER_H, height: height - RULER_H }} />}
    </>
  );
}
