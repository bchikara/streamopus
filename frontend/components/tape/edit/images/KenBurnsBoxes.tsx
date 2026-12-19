'use client';

import { useRef, type KeyboardEvent, type PointerEvent as ReactPointerEvent } from 'react';
import { canvasOf } from '@/lib/edit/layout';
import { baseView, CENTRE, MAX_IMAGE_ZOOM, MIN_IMAGE_ZOOM, viewOf, type ImageFrame, type View } from '@/lib/edit/keyframes';
import { setImageLook } from '@/lib/edit/images';
import { FOCUS_DARK } from '@/components/tape/ui';
import type { Editor } from '../editor';
import { imageClipOf, imageUi, stillUrl, useEditingImage, type ImageTarget } from './imageUi';

/**
 * Ken Burns framing on the preview (iMovie's Crop > Ken Burns: the whole photo with a Start box and an End
 * box, each the canvas's shape; drag a box to move it, drag its corner to zoom). The picture is shown whole
 * so both boxes can be seen and reached, whatever the clip's own framing. Each drag shows live and is one
 * undo step; the boxes land where the clip will really frame (lib/edit/keyframes.ts viewOf keeps a box
 * inside the picture when it fits there and centres it when it is wider, as with Fit).
 * Keys, with a box focused: arrows move it, + and - zoom.
 */

type Which = 'from' | 'to';
interface Drag { which: Which; kind: 'move' | 'zoom'; x0: number; y0: number; orig: View; moved: boolean }

/** The whole picture inside the canvas, as fractions of it. */
function contained(img: { w: number; h: number }, canvas: { w: number; h: number }) {
  const a = img.w / img.h;
  const A = canvas.w / canvas.h;
  return a > A ? { x: 0, y: (1 - A / a) / 2, w: 1, h: A / a } : { x: (1 - a / A) / 2, y: 0, w: a / A, h: 1 };
}

const r4 = (n: number) => Math.round(n * 10000) / 10000;

/** A framing from a view's centre and width (picture units), as it will really land. */
function framer(img: { w: number; h: number }, canvas: { w: number; h: number }, fill: boolean) {
  return (cx: number, cy: number, w: number): ImageFrame => {
    const z = Math.min(MAX_IMAGE_ZOOM, Math.max(MIN_IMAGE_ZOOM, baseView(img, canvas, fill).w / w));
    const v = viewOf(img, canvas, fill, { x: cx, y: cy, z });
    return { x: r4(Math.min(1, Math.max(0, v.x + v.w / 2))), y: r4(Math.min(1, Math.max(0, v.y + v.h / 2))), z: r4(z) };
  };
}

function useBoxDrag(editor: Editor, target: ImageTarget, host: React.RefObject<HTMLDivElement | null>) {
  const drag = useRef<Drag | null>(null);
  const img = { w: target.still.width, h: target.still.height };
  const canvas = canvasOf(editor.store.doc.format);
  const fill = target.clip.image?.fill === true;
  const pic = contained(img, canvas);
  const frameOf = framer(img, canvas, fill);
  const apply = (which: Which, f: ImageFrame, live: boolean) => {
    const { store } = editor;
    const next = setImageLook(live ? store.base() : store.doc, target.clip.id, { [which]: f });
    if (!next) return;
    if (live) store.preview(next); else store.commit(next, which === 'from' ? 'Set the Ken Burns start' : 'Set the Ken Burns end');
  };
  const move = (e: PointerEvent) => {
    const d = drag.current;
    const r = host.current?.getBoundingClientRect();
    if (!d || !r) return;
    const dx = (e.clientX - d.x0) / r.width / pic.w;
    const dy = (e.clientY - d.y0) / r.height / pic.h;
    if (!d.moved && Math.abs(e.clientX - d.x0) + Math.abs(e.clientY - d.y0) < 3) return;
    d.moved = true;
    const cx = d.orig.x + d.orig.w / 2;
    const cy = d.orig.y + d.orig.h / 2;
    if (d.kind === 'move') apply(d.which, frameOf(cx + dx, cy + dy, d.orig.w), true);
    else {
      // The corner follows the pointer: the box grows or shrinks about its centre, keeping the canvas's shape.
      const px = (e.clientX - r.left) / r.width;
      const half = Math.abs((px - pic.x) / pic.w - cx);
      apply(d.which, frameOf(cx, cy, Math.max(0.01, 2 * half)), true);
    }
  };
  const end = () => {
    const d = drag.current;
    drag.current = null;
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', end);
    window.removeEventListener('pointercancel', end);
    if (d?.moved) editor.store.settle(d.which === 'from' ? 'Set the Ken Burns start' : 'Set the Ken Burns end');
  };
  const start = (e: ReactPointerEvent, which: Which, kind: Drag['kind'], orig: View) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    drag.current = { which, kind, x0: e.clientX, y0: e.clientY, orig, moved: false };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', end);
    window.addEventListener('pointercancel', end);
  };
  const nudge = (e: KeyboardEvent, which: Which, v: View) => {
    const step = e.shiftKey ? 0.05 : 0.01;
    const cx = v.x + v.w / 2;
    const cy = v.y + v.h / 2;
    const by: Record<string, [number, number, number]> = { ArrowLeft: [-step, 0, 1], ArrowRight: [step, 0, 1], ArrowUp: [0, -step, 1], ArrowDown: [0, step, 1], '+': [0, 0, 1 / 1.05], '=': [0, 0, 1 / 1.05], '-': [0, 0, 1.05] };
    const k = by[e.key];
    if (!k) return;
    e.preventDefault();
    e.stopPropagation();
    apply(which, frameOf(cx + k[0], cy + k[1], v.w * k[2]), false);
  };
  return { pic, start, nudge, img, canvas, fill };
}

function Box({ which, v, pic, onStart, onKey }: { which: Which; v: View; pic: { x: number; y: number; w: number; h: number }; onStart: (e: ReactPointerEvent, kind: Drag['kind']) => void; onKey: (e: KeyboardEvent) => void }) {
  const start = which === 'from';
  const color = start ? '#C7F000' : '#FFFFFF';
  const style = { left: `${(pic.x + v.x * pic.w) * 100}%`, top: `${(pic.y + v.y * pic.h) * 100}%`, width: `${v.w * pic.w * 100}%`, height: `${v.h * pic.h * 100}%`, borderColor: color };
  return (
    <div role="button" tabIndex={0} data-testid={`kb-${start ? 'start' : 'end'}`} aria-label={`${start ? 'Start' : 'End'} framing. Drag to move it, drag its corner to zoom; arrow keys move it, + and - zoom.`}
      onPointerDown={(e) => onStart(e, 'move')} onKeyDown={onKey}
      className={`absolute cursor-move touch-none border-2 ${start ? '' : 'border-dashed'} ${FOCUS_DARK}`} style={style}>
      <span className="absolute left-0 top-0 rounded-br-[6px] px-1.5 py-0.5 text-[11px] font-semibold text-black" style={{ background: color }}>{start ? 'Start' : 'End'}</span>
      <span data-handle="zoom" onPointerDown={(e) => onStart(e, 'zoom')} title="Drag to zoom" className="absolute bottom-0 right-0 h-3.5 w-3.5 translate-x-1/2 translate-y-1/2 cursor-nwse-resize touch-none rounded-[3px] border-2 bg-black" style={{ borderColor: color }} />
    </div>
  );
}

export function KenBurnsBoxes({ editor }: { editor: Editor }) {
  const editing = useEditingImage();
  const host = useRef<HTMLDivElement>(null);
  const target = editing ? imageClipOf(editor, editor.store.doc, editing) : null;
  if (!target) return null;
  return <Boxes editor={editor} target={target} host={host} />;
}

function Boxes({ editor, target, host }: { editor: Editor; target: ImageTarget; host: React.RefObject<HTMLDivElement | null> }) {
  const d = useBoxDrag(editor, target, host);
  const look = target.clip.image;
  const from = viewOf(d.img, d.canvas, d.fill, look?.from ?? CENTRE);
  const to = look?.to ? viewOf(d.img, d.canvas, d.fill, look.to) : null;
  return (
    <div ref={host} data-testid="kb-editor" className="absolute inset-0 z-30 overflow-hidden bg-black">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={stillUrl(target.still)} alt="" draggable={false} className="pointer-events-none absolute max-w-none opacity-60" style={{ left: `${d.pic.x * 100}%`, top: `${d.pic.y * 100}%`, width: `${d.pic.w * 100}%`, height: `${d.pic.h * 100}%` }} />
      <Box which="from" v={from} pic={d.pic} onStart={(e, kind) => d.start(e, 'from', kind, from)} onKey={(e) => d.nudge(e, 'from', from)} />
      {to && <Box which="to" v={to} pic={d.pic} onStart={(e, kind) => d.start(e, 'to', kind, to)} onKey={(e) => d.nudge(e, 'to', to)} />}
      <div className="absolute inset-x-0 bottom-0 flex items-center gap-2 bg-black/70 px-3 py-2 text-[12px] text-white">
        <span className="min-w-0 flex-1">{to ? 'Drag the Start and End boxes; the clip moves from one to the other.' : 'Drag the box to frame the picture.'}</span>
        <button type="button" data-testid="kb-done" onClick={() => imageUi.edit(null)} className={`rounded-full bg-[#C7F000] px-3 py-1 font-semibold text-black ${FOCUS_DARK}`}>Done</button>
      </div>
    </div>
  );
}
