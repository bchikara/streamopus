'use client';

import { GripHorizontal } from 'lucide-react';
import { clipLength, FRAME_SEC, SOURCE_STRIDE, spoken, trimBounds, trimClip, type ClipEdge, type EditClip } from '@/lib/edit/doc';
import { timecode } from '@/lib/edit/timeline';
import type { Editor } from '../editor';
import { ClipFades } from './ClipFades';
import { GRIP_H, TRACK_TOP, type Block } from './geometry';
import type { Moving } from './useTimelineDrag';
import { isPicked, pickWith } from '../selection/ops';

/**
 * The kept clips as blocks. Each is one focusable item: Enter selects it and
 * puts the playhead at its start (Shift+Enter or Cmd/Ctrl+Enter adds it to a multi-selection); its two edges are sliders (arrow keys trim
 * by a frame, Shift by a second); Alt+arrows move it in the order. Pointer
 * gestures are handled by useTimelineDrag through the `data-role` attributes.
 */

const FOCUS_IN = 'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-black';

function EdgeHandle({ editor, clip, edge, n }: { editor: Editor; clip: EditClip; edge: ClipEdge; n: number }) {
  const { store, source } = editor;
  const bounds = trimBounds(store.doc, clip.id, edge, source.duration);
  const nudge = (delta: number) => {
    const next = trimClip(store.doc, clip.id, edge, clip[edge] + delta, source.duration);
    if (next) store.commit(next, (edge === 'start') === (delta > 0) ? `Trimmed ${spoken(Math.abs(delta))}` : `Extended ${spoken(Math.abs(delta))}`);
  };
  return (
    <span data-role="handle" data-edge={edge} role="slider" tabIndex={0} aria-orientation="horizontal"
      aria-label={`${edge === 'start' ? 'Start' : 'End'} of clip ${n}`} aria-valuemin={bounds?.min ?? 0} aria-valuemax={bounds?.max ?? source.duration} aria-valuenow={clip[edge]} aria-valuetext={`${timecode(clip[edge] % SOURCE_STRIDE, true)} in ${clip.start >= SOURCE_STRIDE ? 'its file' : 'the take'}`}
      onKeyDown={(e) => {
        if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
        e.preventDefault(); e.stopPropagation();
        nudge((e.key === 'ArrowLeft' ? -1 : 1) * (e.shiftKey ? 1 : FRAME_SEC));
      }}
      className={`group/h absolute inset-y-0 z-[3] w-[9px] cursor-ew-resize touch-none ${edge === 'start' ? 'left-0' : 'right-0'} ${FOCUS_IN}`}>
      <span className={`absolute inset-y-[5px] w-[3px] rounded-full bg-black opacity-0 transition-opacity group-hover/h:opacity-100 group-focus-visible/h:opacity-100 ${edge === 'start' ? 'left-[2px]' : 'right-[2px]'}`} />
    </span>
  );
}

export function Clips({ editor, blocks, moving, height, from, to }: { editor: Editor; blocks: Block[]; moving: Moving | null; height: number; /** Only blocks touching this stretch of content pixels are rendered. */ from: number; to: number }) {
  const { selection, select, player } = editor;
  const count = blocks.length;
  return (
    <>
      {blocks.map((b) => {
        if (b.x + b.w < from || b.x > to) return null;
        const { clip, index } = b.span;
        const picked = isPicked(selection, 'clip', clip.id);
        const dragged = moving?.id === clip.id;
        return (
          <div key={clip.id} data-role="body" data-clip={clip.id} data-testid="edit-clip" role="button" tabIndex={0} aria-pressed={picked}
            aria-label={`Clip ${index + 1} of ${count}, ${spoken(clipLength(clip))}, from ${timecode(clip.start % SOURCE_STRIDE)} in ${clip.start >= SOURCE_STRIDE ? 'an added file' : 'the take'}`} data-source={clip.start >= SOURCE_STRIDE ? 'added' : 'take'}
            onKeyDown={(e) => { if (e.key === 'Enter' && e.target === e.currentTarget) { e.preventDefault(); if (pickWith(editor, { kind: 'clip', id: clip.id }, e)) return; select({ kind: 'clip', id: clip.id }); player.seek(b.span.from); } }}
            className={`absolute select-none overflow-hidden rounded-[8px] border-[1.5px] border-black ${picked ? 'bg-[#EAF9A6] shadow-[0_0_0_1.5px_#000]' : 'bg-white'} ${dragged ? 'z-[1] shadow-[0_3px_0_0_#000]' : ''} ${FOCUS_IN}`}
            style={{ left: b.x, width: Math.max(2, b.w), top: TRACK_TOP, height, transform: dragged ? `translateX(${moving.dx}px)` : undefined }}>
            <div data-role="grip" title="Drag to move this clip" className={`flex cursor-grab items-center gap-1 border-b border-black/15 px-1.5 text-[10px] font-medium leading-none text-[#4A4E55] active:cursor-grabbing ${picked ? 'bg-[#C7F000]' : 'bg-[#F1F2F4]'}`} style={{ height: GRIP_H }}>
              {b.w > 26 && <GripHorizontal size={11} aria-hidden className="shrink-0" />}
              {b.w > 76 && <span className="truncate tabular-nums">{spoken(clipLength(clip))}</span>}
            </div>
            <ClipFades editor={editor} clip={clip} n={index + 1} width={Math.max(2, b.w)} height={height} />
            {b.w > 20 && <EdgeHandle editor={editor} clip={clip} edge="start" n={index + 1} />}
            {b.w > 20 && <EdgeHandle editor={editor} clip={clip} edge="end" n={index + 1} />}
          </div>
        );
      })}
    </>
  );
}
