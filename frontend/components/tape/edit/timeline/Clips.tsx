'use client';

import { GripHorizontal, ImageIcon, Pause, Repeat2, Rewind, X } from 'lucide-react';
import { clipLength, FRAME_SEC, isGap, removeClip, setHold, sourceEdge, SOURCE_STRIDE, spoken, trimBounds, trimClip, type ClipEdge, type EditClip } from '@/lib/edit/doc';
import { isFreeze, isReversed, speedLabel, speedOf } from '@/lib/edit/clipTime';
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
 * A clip at another speed, reversed or a freeze frame carries a small badge in its grip
 * ("2x", a rewind mark, a pause mark), as iMovie and CapCut mark retimed clips on the clip itself.
 */

const FOCUS_IN = 'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-black';

/** What the clip's badge says, or null for a plain clip. */
function timingBadge(clip: EditClip, picture = false): { text: string; label: string; icon?: 'freeze' | 'reverse' | 'image' | 'repeat' } | null {
  if (picture) return { text: clip.image?.to ? 'Ken Burns' : 'Image', label: clip.image?.to ? 'picture with Ken Burns' : 'picture', icon: 'image' };
  if (isFreeze(clip)) return { text: 'Freeze', label: 'freeze frame', icon: 'freeze' };
  const speed = speedOf(clip);
  if (isReversed(clip)) return { text: speed !== 1 ? speedLabel(speed) : 'Rev', label: speed !== 1 ? `reversed at ${speedLabel(speed)}` : 'reversed', icon: 'reverse' };
  if (speed !== 1) return { text: speedLabel(speed), label: `at ${speedLabel(speed)}` };
  // A copy plays its stretch of the take again (lib/edit/clipCopy.ts).
  return clip.repeat ? { text: 'Again', label: 'plays a part shown earlier again', icon: 'repeat' } : null;
}

function EdgeHandle({ editor, clip, edge, n }: { editor: Editor; clip: EditClip; edge: ClipEdge; n: number }) {
  const { store, source } = editor;
  // The timeline edge moves a source edge (a reversed clip's left edge is its end), or a freeze frame's hold.
  const src = sourceEdge(clip, edge);
  const bounds = isFreeze(clip) ? null : trimBounds(store.doc, clip.id, src.edge, source.duration);
  const nudge = (delta: number) => {
    const next = isFreeze(clip) ? setHold(store.doc, clip.id, clipLength(clip) + (edge === 'end' ? delta : -delta)) : trimClip(store.doc, clip.id, src.edge, clip[src.edge] + src.k * delta, source.duration);
    if (next) store.commit(next, (edge === 'start') === (delta > 0) ? `Trimmed ${spoken(Math.abs(delta))}` : `Extended ${spoken(Math.abs(delta))}`);
  };
  return (
    <span data-role="handle" data-edge={edge} role="slider" tabIndex={0} aria-orientation="horizontal"
      aria-label={`${edge === 'start' ? 'Start' : 'End'} of clip ${n}`} aria-valuemin={bounds?.min ?? 0} aria-valuemax={bounds?.max ?? source.duration} aria-valuenow={clip[src.edge]} aria-valuetext={`${timecode(clip[src.edge] % SOURCE_STRIDE, true)} in ${clip.start >= SOURCE_STRIDE ? 'its file' : 'the take'}`}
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

/**
 * A gap left by Lift (lib/edit/clipCopy.ts): an empty dashed block, as Premiere and Final Cut draw a gap, that can be
 * picked, trimmed by its edges, dragged, and closed with its x (or Delete), so what follows closes up.
 */
function GapBlock({ editor, b, n, count, picked, dx, height }: { editor: Editor; b: Block; n: number; count: number; picked: boolean; dx: number; height: number }) {
  const { clip } = b.span;
  const close = () => { const next = removeClip(editor.store.doc, clip.id); if (next) editor.store.commit(next, `Closed a ${spoken(clipLength(clip))} gap`); };
  return (
    <div data-role="body" data-clip={clip.id} data-testid="edit-gap" role="button" tabIndex={0} aria-pressed={picked}
      aria-label={`Gap ${n} of ${count}, ${spoken(clipLength(clip))}: nothing plays here. Delete closes it up`}
      onKeyDown={(e) => { if (e.key === 'Enter' && e.target === e.currentTarget) { e.preventDefault(); if (pickWith(editor, { kind: 'clip', id: clip.id }, e)) return; editor.select({ kind: 'clip', id: clip.id }); editor.player.seek(b.span.from); } }}
      className={`absolute select-none overflow-hidden rounded-[8px] border-[1.5px] border-dashed border-black ${picked ? 'bg-[#EAF9A6]' : 'bg-[repeating-linear-gradient(135deg,#F6F7F8_0_6px,#ECEDEF_6px_12px)]'} ${FOCUS_IN}`}
      style={{ left: b.x, width: Math.max(2, b.w), top: TRACK_TOP, height, transform: dx ? `translateX(${dx}px)` : undefined }}>
      <div data-role="grip" title="Drag to move this gap" className="flex cursor-grab items-center gap-1 px-1.5 text-[10px] font-semibold leading-none text-[#4A4E55]" style={{ height: GRIP_H }}>
        {b.w > 34 && <span>Gap</span>}
        {b.w > 76 && <span className="truncate font-medium tabular-nums">{spoken(clipLength(clip))}</span>}
      </div>
      {b.w > 30 && (
        <button type="button" data-testid="edit-gap-close" onClick={(e) => { e.stopPropagation(); close(); }} onPointerDown={(e) => e.stopPropagation()}
          title="Close the gap: what follows moves up" aria-label={`Close gap ${n}`}
          className={`absolute left-1/2 top-[calc(50%+8px)] z-[7] grid h-5 w-5 -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full before:absolute before:content-[''] before:-inset-[2px] border-[1.5px] border-black bg-white hover:bg-[#C7F000] ${FOCUS_IN}`}>
          <X size={11} aria-hidden />
        </button>
      )}
      {b.w > 20 && <EdgeHandle editor={editor} clip={clip} edge="start" n={n} />}
      {b.w > 20 && <EdgeHandle editor={editor} clip={clip} edge="end" n={n} />}
    </div>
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
        if (isGap(clip)) return <GapBlock key={clip.id} editor={editor} b={b} n={index + 1} count={count} picked={picked} dx={dragged ? moving.dx : 0} height={height} />;
        const badge = timingBadge(clip, Boolean(editor.sources.at(clip.start).source?.still));
        return (
          <div key={clip.id} data-role="body" data-clip={clip.id} data-testid="edit-clip" role="button" tabIndex={0} aria-pressed={picked}
            aria-label={`Clip ${index + 1} of ${count}, ${spoken(clipLength(clip))}${badge ? `, ${badge.label}` : ''}, from ${timecode(clip.start % SOURCE_STRIDE)} in ${clip.start >= SOURCE_STRIDE ? 'an added file' : 'the take'}`} data-source={clip.start >= SOURCE_STRIDE ? 'added' : 'take'} data-timing={badge?.text}
            onKeyDown={(e) => { if (e.key === 'Enter' && e.target === e.currentTarget) { e.preventDefault(); if (pickWith(editor, { kind: 'clip', id: clip.id }, e)) return; select({ kind: 'clip', id: clip.id }); player.seek(b.span.from); } }}
            className={`absolute select-none overflow-hidden rounded-[8px] border-[1.5px] border-black ${picked ? 'bg-[#EAF9A6] shadow-[0_0_0_1.5px_#000]' : 'bg-white'} ${dragged ? 'z-[1] shadow-[0_3px_0_0_#000]' : ''} ${FOCUS_IN}`}
            style={{ left: b.x, width: Math.max(2, b.w), top: TRACK_TOP, height, transform: dragged ? `translateX(${moving.dx}px)` : undefined }}>
            <div data-role="grip" title="Drag to move this clip" className={`flex cursor-grab items-center gap-1 border-b border-black/15 px-1.5 text-[10px] font-medium leading-none text-[#4A4E55] active:cursor-grabbing ${picked ? 'bg-[#C7F000]' : 'bg-[#F1F2F4]'}`} style={{ height: GRIP_H }}>
              {b.w > 26 && <GripHorizontal size={11} aria-hidden className="shrink-0" />}
              {badge && b.w > 30 && (
                <span data-testid="clip-timing" className="inline-flex shrink-0 items-center gap-0.5 rounded-full bg-black px-1 py-[1px] text-[9px] font-semibold leading-none text-white">
                  {badge.icon === 'freeze' && <Pause size={8} aria-hidden />}
                  {badge.icon === 'reverse' && <Rewind size={8} aria-hidden />}
                  {badge.icon === 'image' && <ImageIcon size={8} aria-hidden />}
                  {badge.icon === 'repeat' && <Repeat2 size={8} aria-hidden />}
                  {b.w > 56 || !badge.icon ? badge.text : null}
                </span>
              )}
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
