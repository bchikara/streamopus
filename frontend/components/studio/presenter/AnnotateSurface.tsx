'use client';

import { useEffect, useRef, type PointerEvent as ReactPointerEvent } from 'react';
import { BATCH_MS, DEFAULT_SPOT_R, normalizePoint, PointBatcher, type AnnotColor, type AnnotOp, type PointerTool } from '@/lib/stage/annotation';

/**
 * The input side of drawing on the program: a transparent sheet over the
 * picture that turns the pointer into marks (Zoom's annotate and the
 * PowerPoint presenter view work the same: pick a tool, draw on the slide).
 * Points are fractions of this sheet; `toCanvas` places them on the program
 * canvas when the sheet covers only a slide (the presenter window).
 * Batches leave at most every BATCH_MS (lib/stage/annotation.ts PointBatcher).
 */

interface Props {
  tool: PointerTool;
  color: AnnotColor;
  send: (ops: AnnotOp[]) => void;
  toCanvas?: (u: number, v: number) => [number, number];
  label: string;
}

let strokeSeq = 0;
const newStrokeId = () => `${Date.now().toString(36)}${(strokeSeq++).toString(36)}`.slice(-24);

export function AnnotateSurface({ tool, color, send, toCanvas, label }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const batcher = useRef(new PointBatcher());
  const stroke = useRef<string | null>(null);
  const live = useRef({ send, tool });
  live.current = { send, tool };

  // Flush on a timer so the last points of a stroke go out even when the pointer stops.
  useEffect(() => {
    const id = window.setInterval(() => {
      const ops = batcher.current.take(performance.now());
      if (ops) live.current.send(ops);
    }, BATCH_MS);
    return () => window.clearInterval(id);
  }, []);

  // Leaving the spotlight tool turns the spotlight off.
  useEffect(() => {
    if (tool !== 'spotlight') return;
    return () => { live.current.send([{ t: 'spot', off: true }]); };
  }, [tool]);

  const at = (e: ReactPointerEvent<HTMLDivElement>): [number, number] => {
    const [u, v] = normalizePoint(e.clientX, e.clientY, e.currentTarget.getBoundingClientRect());
    return toCanvas ? toCanvas(u, v) : [u, v];
  };

  const onDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (tool !== 'pen' && tool !== 'highlighter') return;
    e.currentTarget.setPointerCapture(e.pointerId);
    stroke.current = newStrokeId();
    const [x, y] = at(e);
    batcher.current.stroke(stroke.current, tool, color, x, y);
  };

  const onMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const [x, y] = at(e);
    if (tool === 'laser') batcher.current.laserAt(x, y, performance.now());
    else if (tool === 'spotlight') batcher.current.push({ t: 'spot', x, y, r: DEFAULT_SPOT_R });
    else if (stroke.current) batcher.current.stroke(stroke.current, tool, color, x, y);
  };

  const onUp = () => {
    if (!stroke.current) return;
    stroke.current = null;
    batcher.current.lift();
    const ops = batcher.current.take(performance.now(), true);
    if (ops) send(ops);
  };

  return (
    <div
      ref={ref}
      role="application"
      aria-label={label}
      data-testid="annotate-surface"
      onPointerDown={onDown}
      onPointerMove={onMove}
      onPointerUp={onUp}
      onPointerCancel={onUp}
      className="absolute inset-0 z-20 touch-none"
      style={{ cursor: tool === 'laser' || tool === 'spotlight' ? 'none' : 'crosshair' }}
    />
  );
}
