'use client';

import { useEffect, useRef, useState, type PointerEvent } from 'react';
import { COLOURS, arrowHead, draw, penPath, thin, toFrame, useDraw, type Shape } from '@/lib/review/annotations';

/**
 * The drawing layer over the frame (tracker collab-frame-annotations).
 * Frame.io's pattern: while a comment is being drawn the frame takes the
 * pointer (arrow and box by dragging, freehand by moving), everything else
 * passes through; an opened comment's drawing sits on the paused frame and
 * goes away the moment the player plays. Coordinates are fractions of this
 * layer, which covers the frame (the editor's Preview overlay, the review
 * player's box).
 */

function ShapeView({ s, w, h }: { s: Shape; w: number; h: number }) {
  const stroke = COLOURS[s.c];
  const common = { stroke, strokeWidth: 3, fill: 'none', strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const };
  if (s.t === 'box') {
    const [x1, y1, x2, y2] = s.p;
    return <rect x={Math.min(x1, x2) * w} y={Math.min(y1, y2) * h} width={Math.abs(x2 - x1) * w} height={Math.abs(y2 - y1) * h} rx={4} {...common} />;
  }
  if (s.t === 'arrow') return <g {...common}><line x1={s.p[0] * w} y1={s.p[1] * h} x2={s.p[2] * w} y2={s.p[3] * h} /><path d={arrowHead(s.p, w, h)} /></g>;
  return <path d={penPath(s.p, w, h)} {...common} />;
}

/** `playing`: the player is playing (an opened drawing hides). */
export function AnnotationLayer({ playing }: { playing: boolean }) {
  const d = useDraw();
  const box = useRef<SVGSVGElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [live, setLive] = useState<Shape | null>(null);
  useEffect(() => { if (playing) draw.hide(); }, [playing]);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const measure = () => setSize({ w: el.clientWidth, h: el.clientHeight });
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const at = (e: PointerEvent) => toFrame(e.clientX, e.clientY, (box.current as SVGSVGElement).getBoundingClientRect());
  const down = (e: PointerEvent) => {
    if (!d.drawing) return;
    e.preventDefault();
    (e.target as Element).setPointerCapture?.(e.pointerId);
    const [x, y] = at(e);
    setLive({ t: d.tool, c: d.colour, p: d.tool === 'pen' ? [x, y] : [x, y, x, y] });
  };
  const move = (e: PointerEvent) => {
    if (!live) return;
    const [x, y] = at(e);
    setLive(live.t === 'pen' ? { ...live, p: [...live.p, x, y] } : { ...live, p: [live.p[0], live.p[1], x, y] });
  };
  const up = () => {
    if (!live) return;
    const p = live.t === 'pen' ? thin(live.p) : live.p;
    const tiny = live.t !== 'pen' && Math.hypot(p[2] - p[0], p[3] - p[1]) < 0.01;
    if (!tiny && p.length >= 4) draw.add({ ...live, p });
    setLive(null);
  };
  const shapes = d.drawing ? [...d.shapes, ...(live ? [live] : [])] : d.shown ?? [];
  return (
    <svg ref={box} data-testid="annotation-layer" data-drawing={d.drawing ? 'true' : 'false'} data-shapes={shapes.length}
      className={`absolute inset-0 h-full w-full ${d.drawing ? 'pointer-events-auto cursor-crosshair touch-none' : 'pointer-events-none'}`}
      onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={() => setLive(null)} aria-hidden={!d.drawing}
      aria-label={d.drawing ? 'Draw on the frame' : undefined}>
      {d.drawing && <rect x={1} y={1} width={Math.max(0, size.w - 2)} height={Math.max(0, size.h - 2)} fill="none" stroke="#C7F000" strokeWidth={2} strokeDasharray="6 4" />}
      {size.w > 0 && shapes.map((s, i) => <ShapeView key={i} s={s} w={size.w} h={size.h} />)}
    </svg>
  );
}
