'use client';

import { useRef, useState } from 'react';
import { SceneRenderer, type StageTile } from '@/components/stage/SceneRenderer';
import type { CanvasFormat } from '@/lib/stage/vertical';
import { assetUrl } from '@/lib/stage/assets';
import { heardOnly, type Layer, type Scene } from '@/lib/stage/scene';
import { snapEdge, snapLines, snapMove } from './snap';
import { CANVAS } from '@/lib/stage/vertical';
import { useBrand } from './ColorField';

/**
 * The OBS-style canvas: the real renderer underneath (so the editor shows
 * exactly what the stream shows), with a hit box per layer on top. Click to
 * select, Shift or Cmd/Ctrl-click to add, drag on empty canvas to box-select.
 * Drag to move (all selected together), drag a handle to resize (Shift keeps
 * the shape), Alt/Option-drag a handle to crop. Edges snap to the canvas and
 * other layers with guides; hold Cmd/Ctrl while dragging to place freely.
 */

export type Handle = 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w';
export const HANDLES: Handle[] = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'];
export const POS: Record<Handle, { left: string; top: string; cursor: string }> = {
  nw: { left: '0%', top: '0%', cursor: 'nwse-resize' }, n: { left: '50%', top: '0%', cursor: 'ns-resize' }, ne: { left: '100%', top: '0%', cursor: 'nesw-resize' },
  e: { left: '100%', top: '50%', cursor: 'ew-resize' }, se: { left: '100%', top: '100%', cursor: 'nwse-resize' }, s: { left: '50%', top: '100%', cursor: 'ns-resize' },
  sw: { left: '0%', top: '100%', cursor: 'nesw-resize' }, w: { left: '0%', top: '50%', cursor: 'ew-resize' },
};

interface Drag { kind: 'move' | Handle; crop: boolean; aspect: boolean; x0: number; y0: number; orig: Layer; group: Layer[] }
interface Marquee { x0: number; y0: number; x1: number; y1: number; add: boolean; /** Selected on a plain click (a background clicked without dragging). */ click?: string }

/** Stand-in people so a layout can be judged for any headcount before going live. */
export const sample = (n: number): StageTile[] => Array.from({ length: n }, (_, i) => (i === 0 ? { key: 'host', name: 'Host', stream: null, cameraOn: false, host: true } : { key: `g${i}`, name: `Guest ${i}`, stream: null, cameraOn: false }));

export function resized(o: Layer, h: Handle, dx: number, dy: number, aspect: boolean, lines: { xs: number[]; ys: number[] }) {
  let left = o.x, right = o.x + o.w, top = o.y, bottom = o.y + o.h;
  const guides: { x: number | null; y: number | null } = { x: null, y: null };
  if (h.includes('w')) { const s = snapEdge(left + dx, lines.xs); left = s.value; guides.x = s.guide; }
  if (h.includes('e')) { const s = snapEdge(right + dx, lines.xs); right = s.value; guides.x = s.guide; }
  if (h.includes('n')) { const s = snapEdge(top + dy, lines.ys); top = s.value; guides.y = s.guide; }
  if (h.includes('s')) { const s = snapEdge(bottom + dy, lines.ys); bottom = s.value; guides.y = s.guide; }
  let w = Math.max(1, right - left), hgt = Math.max(1, bottom - top);
  if (aspect && h.length === 2) { const ratio = o.w / o.h; if (w / hgt > ratio) hgt = w / ratio; else w = hgt * ratio; if (h.includes('w')) left = right - w; if (h.includes('n')) top = bottom - hgt; }
  return { patch: { x: left, y: top, w, h: hgt }, guides };
}

export function cropped(o: Layer, h: Handle, dx: number, dy: number): Partial<Layer> {
  const visW = 100 - o.crop.l - o.crop.r, visH = 100 - o.crop.t - o.crop.b;
  const c = { ...o.crop };
  let { x, y, w, h: hh } = o;
  const clamp = (v: number) => Math.max(0, Math.min(90, v));
  if (h.includes('w')) { const d = Math.min(dx, o.w - 1); c.l = clamp(o.crop.l + (d / o.w) * visW); x = o.x + d; w = o.w - d; }
  if (h.includes('e')) { const d = Math.max(dx, 1 - o.w); c.r = clamp(o.crop.r - (d / o.w) * visW); w = o.w + d; }
  if (h.includes('n')) { const d = Math.min(dy, o.h - 1); c.t = clamp(o.crop.t + (d / o.h) * visH); y = o.y + d; hh = o.h - d; }
  if (h.includes('s')) { const d = Math.max(dy, 1 - o.h); c.b = clamp(o.crop.b - (d / o.h) * visH); hh = o.h + d; }
  return { x, y, w, h: hh, crop: c };
}

type Patches = Record<string, Partial<Layer>>;
const canvasPct = (e: { clientX: number; clientY: number }, r: DOMRect) => ({ x: ((e.clientX - r.left) / r.width) * 100, y: ((e.clientY - r.top) / r.height) * 100 });
const hits = (l: Layer, m: Marquee) => {
  const x0 = Math.min(m.x0, m.x1), x1 = Math.max(m.x0, m.x1), y0 = Math.min(m.y0, m.y1), y1 = Math.max(m.y0, m.y1);
  return l.x < x1 && l.x + l.w > x0 && l.y < y1 && l.y + l.h > y0;
};

function moveGroup(d: Drag, dx: number, dy: number, free: boolean, layers: Layer[]) {
  const ids = d.group.map((l) => l.id);
  const bx = Math.min(...d.group.map((l) => l.x)), by = Math.min(...d.group.map((l) => l.y));
  const bw = Math.max(...d.group.map((l) => l.x + l.w)) - bx, bh = Math.max(...d.group.map((l) => l.y + l.h)) - by;
  const lines = snapLines(layers, ids);
  const sx = free ? { shift: 0, guide: null } : snapMove(bx + dx, bw, lines.xs);
  const sy = free ? { shift: 0, guide: null } : snapMove(by + dy, bh, lines.ys);
  const patches: Patches = {};
  for (const l of d.group) patches[l.id] = { x: l.x + dx + sx.shift, y: l.y + dy + sy.shift };
  return { patches, guides: { x: sx.guide, y: sy.guide } };
}

export function EditorCanvas({ scene, selected, onSelect, onPreview, onCommit, sources, cropMode = false, noCrop = false, onMenu, people = 3, scenes, format = 'landscape' }: {
  scene: Scene; selected: string[]; onSelect: (ids: string[]) => void; sources?: Map<string, MediaStream>;
  /** Handles crop instead of resize, without holding Alt (the visible Crop button). */
  cropMode?: boolean;
  /** Alt never crops (a producer who may only arrange, lib/stage/producerLimits.ts). */
  noCrop?: boolean;
  onMenu?: (id: string | null, x: number, y: number) => void; people?: number; scenes?: Scene[];
  onPreview: (patches: Patches) => void; onCommit: (patches: Patches) => void;
  /** Which canvas is edited; on 9:16 the scene's layers are already its vertical placement. */
  format?: CanvasFormat;
}) {
  const brand = useBrand();
  const box = useRef<HTMLDivElement>(null);
  const drag = useRef<Drag | null>(null);
  const last = useRef<Patches | null>(null);
  const [guides, setGuides] = useState<{ x: number | null; y: number | null }>({ x: null, y: null });
  const [marquee, setMarquee] = useState<Marquee | null>(null);
  const drawn = scene.layers.filter((l) => l.visible && !heardOnly(l));

  const start = (e: React.PointerEvent, layer: Layer, kind: Drag['kind']) => {
    e.stopPropagation();
    // A locked source or an unselected full-canvas background acts like empty canvas: dragging draws a selection box.
    const backdrop = kind === 'move' && !selected.includes(layer.id) && (layer.locked || (layer.w >= 99 && layer.h >= 99 && (layer.type === 'color' || layer.type === 'image')));
    if (backdrop) { startMarquee(e, layer.locked ? undefined : layer.id); return; }
    const add = e.shiftKey || e.metaKey || e.ctrlKey;
    if (kind === 'move' && add) { onSelect(selected.includes(layer.id) ? selected.filter((x) => x !== layer.id) : [...selected, layer.id]); return; }
    const ids = kind === 'move' && selected.includes(layer.id) ? selected : [layer.id];
    if (!selected.includes(layer.id) || kind !== 'move') onSelect(ids);
    const group = scene.layers.filter((l) => ids.includes(l.id) && !l.locked);
    if (layer.locked || group.length === 0) return;
    drag.current = { kind, crop: !noCrop && (e.altKey || cropMode) && kind !== 'move', aspect: e.shiftKey, x0: e.clientX, y0: e.clientY, orig: layer, group };
    last.current = null;
    box.current?.setPointerCapture(e.pointerId);
  };
  const startMarquee = (e: React.PointerEvent, click?: string) => {
    if (e.button !== 0) return;
    const r = box.current?.getBoundingClientRect();
    if (!r) return;
    const p = canvasPct(e, r);
    setMarquee({ x0: p.x, y0: p.y, x1: p.x, y1: p.y, add: e.shiftKey || e.metaKey || e.ctrlKey, click });
    if (!(e.shiftKey || e.metaKey || e.ctrlKey)) onSelect([]);
    box.current?.setPointerCapture(e.pointerId);
  };
  const move = (e: React.PointerEvent) => {
    const r = box.current?.getBoundingClientRect();
    if (!r) return;
    if (marquee) { const p = canvasPct(e, r); setMarquee({ ...marquee, x1: p.x, y1: p.y }); return; }
    const d = drag.current;
    if (!d) return;
    const dx = ((e.clientX - d.x0) / r.width) * 100, dy = ((e.clientY - d.y0) / r.height) * 100;
    const free = e.metaKey || e.ctrlKey;
    let patches: Patches;
    if (d.kind === 'move') {
      const m = moveGroup(d, dx, dy, free, scene.layers);
      patches = m.patches; setGuides(m.guides);
    } else if (d.crop) {
      patches = { [d.orig.id]: cropped(d.orig, d.kind, dx, dy) };
      setGuides({ x: null, y: null });
    } else {
      const lines = free ? { xs: [], ys: [] } : snapLines(scene.layers, d.orig.id);
      const r2 = resized(d.orig, d.kind, dx, dy, d.aspect || e.shiftKey, lines);
      patches = { [d.orig.id]: r2.patch }; setGuides(r2.guides);
    }
    last.current = patches;
    onPreview(patches);
  };
  const end = () => {
    if (marquee) {
      const picked = drawn.filter((l) => !l.locked && hits(l, marquee)).map((l) => l.id);
      const dragged = Math.abs(marquee.x1 - marquee.x0) + Math.abs(marquee.y1 - marquee.y0) > 0.5;
      if (dragged) onSelect(marquee.add ? Array.from(new Set([...selected, ...picked.filter((id) => id !== marquee.click)])) : picked.filter((id) => id !== marquee.click));
      else if (marquee.click) onSelect([marquee.click]);
      setMarquee(null);
      return;
    }
    if (drag.current && last.current) onCommit(last.current);
    drag.current = null; last.current = null; setGuides({ x: null, y: null });
  };

  const sel = drawn.filter((l) => selected.includes(l.id));
  const single = sel.length === 1 ? sel[0] : null;
  const outline = cropMode ? 'outline-[#FF3B1F]' : 'outline-[#C7F000]';
  return (
    <div className="relative select-none bg-[#121316] shadow-[0_0_0_1px_rgba(0,0,0,0.08),0_2px_6px_rgba(0,0,0,0.10)]" style={{ clipPath: 'inset(-8px)' }}>
      <SceneRenderer tiles={sample(people)} scene={scene} mode="edit" asset={assetUrl} sources={sources} scenes={scenes} format={format} placed brand={brand} />
      <div ref={box} className="absolute inset-0 z-10" onPointerMove={move} onPointerUp={end} onPointerCancel={end} onPointerDown={(e) => startMarquee(e)} onContextMenu={(e) => { e.preventDefault(); onMenu?.(null, e.clientX, e.clientY); }}>
        {drawn.map((l) => (
          <div key={l.id} role="button" aria-label={`Select ${l.name}`} tabIndex={-1} onPointerDown={(e) => { if (e.button === 0) start(e, l, 'move'); else e.stopPropagation(); }}
            onContextMenu={(e) => { e.preventDefault(); e.stopPropagation(); if (!selected.includes(l.id)) onSelect([l.id]); onMenu?.(l.id, e.clientX, e.clientY); }}
            className="absolute" style={{ left: `${l.x}%`, top: `${l.y}%`, width: `${l.w}%`, height: `${l.h}%`, transform: l.rotation ? `rotate(${l.rotation}deg)` : undefined, cursor: l.locked ? 'default' : 'move' }} />
        ))}
        {sel.map((l) => (
          <div key={l.id} className={`pointer-events-none absolute outline outline-2 ${outline}`} style={{ left: `${l.x}%`, top: `${l.y}%`, width: `${l.w}%`, height: `${l.h}%`, transform: l.rotation ? `rotate(${l.rotation}deg)` : undefined }}>
            {single && !l.locked && HANDLES.map((h) => (
              <span key={h} onPointerDown={(e) => start(e, l, h)} className="pointer-events-auto absolute h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-[3px] border-2 border-[#C7F000] bg-black" style={{ left: POS[h].left, top: POS[h].top, cursor: POS[h].cursor }} />
            ))}
          </div>
        ))}
        {marquee && <div className="pointer-events-none absolute border border-[#C7F000] bg-[#C7F000]/10" style={{ left: `${Math.min(marquee.x0, marquee.x1)}%`, top: `${Math.min(marquee.y0, marquee.y1)}%`, width: `${Math.abs(marquee.x1 - marquee.x0)}%`, height: `${Math.abs(marquee.y1 - marquee.y0)}%` }} />}
        {single && !single.rotation && !marquee && <Distances l={single} size={CANVAS[format]} />}
        {guides.x !== null && <div className="pointer-events-none absolute inset-y-0 w-px bg-[#FF3B1F]" style={{ left: `${guides.x}%` }} />}
        {guides.y !== null && <div className="pointer-events-none absolute inset-x-0 h-px bg-[#FF3B1F]" style={{ top: `${guides.y}%` }} />}
      </div>
    </div>
  );
}

/**
 * Distance lines (Streamlabs and OBS): from each edge of the selected source
 * to the canvas edge, with the gap in canvas pixels, while it is selected and
 * as it moves. A side that touches the edge shows nothing.
 */
function Distances({ l, size }: { l: Layer; size: { w: number; h: number } }) {
  const gaps = { left: l.x, right: 100 - l.x - l.w, top: l.y, bottom: 100 - l.y - l.h };
  const px = (pct: number, axis: 'w' | 'h') => Math.round((pct / 100) * size[axis]);
  const midX = l.x + l.w / 2; const midY = l.y + l.h / 2;
  const label = 'absolute whitespace-nowrap rounded-[4px] bg-[#FF3B1F] px-1 py-px text-[10px] font-semibold leading-none text-white';
  const show = (g: number) => g > 0.4;
  return (
    <div className="pointer-events-none absolute inset-0" aria-hidden="true">
      {show(gaps.left) && <div className="absolute h-0 border-t border-dashed border-[#FF3B1F]" style={{ left: 0, width: `${gaps.left}%`, top: `${midY}%` }}><span className={`${label} left-1/2 -top-4 -translate-x-1/2`}>{px(gaps.left, 'w')}</span></div>}
      {show(gaps.right) && <div className="absolute h-0 border-t border-dashed border-[#FF3B1F]" style={{ left: `${l.x + l.w}%`, width: `${gaps.right}%`, top: `${midY}%` }}><span className={`${label} left-1/2 -top-4 -translate-x-1/2`}>{px(gaps.right, 'w')}</span></div>}
      {show(gaps.top) && <div className="absolute w-0 border-l border-dashed border-[#FF3B1F]" style={{ top: 0, height: `${gaps.top}%`, left: `${midX}%` }}><span className={`${label} left-1.5 top-1/2 -translate-y-1/2`}>{px(gaps.top, 'h')}</span></div>}
      {show(gaps.bottom) && <div className="absolute w-0 border-l border-dashed border-[#FF3B1F]" style={{ top: `${l.y + l.h}%`, height: `${gaps.bottom}%`, left: `${midX}%` }}><span className={`${label} left-1.5 top-1/2 -translate-y-1/2`}>{px(gaps.bottom, 'h')}</span></div>}
    </div>
  );
}
