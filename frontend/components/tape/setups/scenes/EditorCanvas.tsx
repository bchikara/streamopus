'use client';

import { useRef, useState } from 'react';
import { SceneRenderer, type StageTile } from '@/components/stage/SceneRenderer';
import { assetUrl } from '@/lib/stage/assets';
import { AUDIO_ONLY, type Layer, type Scene } from '@/lib/stage/scene';
import { snapEdge, snapLines, snapMove } from './snap';

/**
 * The OBS-style canvas: the real renderer underneath (so the editor shows
 * exactly what the stream shows), with a hit box per layer on top. Drag to
 * move, drag a handle to resize (Shift keeps the shape), Alt/Option-drag a
 * handle to crop, and edges snap to the canvas and other layers with guides.
 */

type Handle = 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w';
const HANDLES: Handle[] = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'];
const POS: Record<Handle, { left: string; top: string; cursor: string }> = {
  nw: { left: '0%', top: '0%', cursor: 'nwse-resize' }, n: { left: '50%', top: '0%', cursor: 'ns-resize' }, ne: { left: '100%', top: '0%', cursor: 'nesw-resize' },
  e: { left: '100%', top: '50%', cursor: 'ew-resize' }, se: { left: '100%', top: '100%', cursor: 'nwse-resize' }, s: { left: '50%', top: '100%', cursor: 'ns-resize' },
  sw: { left: '0%', top: '100%', cursor: 'nesw-resize' }, w: { left: '0%', top: '50%', cursor: 'ew-resize' },
};

interface Drag { kind: 'move' | Handle; crop: boolean; aspect: boolean; x0: number; y0: number; orig: Layer }

/** Stand-in people so a layout can be judged for any headcount before going live. */
const sample = (n: number): StageTile[] => Array.from({ length: n }, (_, i) => (i === 0 ? { key: 'host', name: 'Host', stream: null, cameraOn: false, host: true } : { key: `g${i}`, name: `Guest ${i}`, stream: null, cameraOn: false }));

function resized(o: Layer, h: Handle, dx: number, dy: number, aspect: boolean, lines: { xs: number[]; ys: number[] }) {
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

function cropped(o: Layer, h: Handle, dx: number, dy: number): Partial<Layer> {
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

export function EditorCanvas({ scene, selected, onSelect, onPreview, onCommit, sources, cropMode = false, onMenu, people = 3 }: {
  scene: Scene; selected: string | null; onSelect: (id: string | null) => void; sources?: Map<string, MediaStream>;
  /** Handles crop instead of resize, without holding Alt (the visible Crop button). */
  cropMode?: boolean; onMenu?: (id: string | null, x: number, y: number) => void; people?: number;
  onPreview: (id: string, patch: Partial<Layer>) => void; onCommit: (id: string, patch: Partial<Layer>) => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const drag = useRef<Drag | null>(null);
  const last = useRef<Partial<Layer> | null>(null);
  const [guides, setGuides] = useState<{ x: number | null; y: number | null }>({ x: null, y: null });

  const start = (e: React.PointerEvent, layer: Layer, kind: Drag['kind']) => {
    e.stopPropagation();
    onSelect(layer.id);
    if (layer.locked) return;
    drag.current = { kind, crop: (e.altKey || cropMode) && kind !== 'move', aspect: e.shiftKey, x0: e.clientX, y0: e.clientY, orig: layer };
    last.current = null;
    box.current?.setPointerCapture(e.pointerId);
  };
  const move = (e: React.PointerEvent) => {
    const d = drag.current; const r = box.current?.getBoundingClientRect();
    if (!d || !r) return;
    const dx = ((e.clientX - d.x0) / r.width) * 100, dy = ((e.clientY - d.y0) / r.height) * 100;
    const lines = snapLines(scene.layers, d.orig.id);
    let patch: Partial<Layer>;
    if (d.kind === 'move') {
      const sx = snapMove(d.orig.x + dx, d.orig.w, lines.xs), sy = snapMove(d.orig.y + dy, d.orig.h, lines.ys);
      patch = { x: d.orig.x + dx + sx.shift, y: d.orig.y + dy + sy.shift };
      setGuides({ x: sx.guide, y: sy.guide });
    } else if (d.crop) {
      patch = cropped(d.orig, d.kind, dx, dy);
      setGuides({ x: null, y: null });
    } else {
      const r2 = resized(d.orig, d.kind, dx, dy, d.aspect || e.shiftKey, lines);
      patch = r2.patch; setGuides(r2.guides);
    }
    last.current = patch;
    onPreview(d.orig.id, patch);
  };
  const end = () => {
    const d = drag.current;
    if (d && last.current) onCommit(d.orig.id, last.current);
    drag.current = null; last.current = null; setGuides({ x: null, y: null });
  };

  const sel = scene.layers.find((l) => l.id === selected && l.visible && !AUDIO_ONLY.includes(l.type));
  return (
    <div className="relative select-none bg-[#121316] shadow-[0_0_0_1px_rgba(0,0,0,0.08),0_2px_6px_rgba(0,0,0,0.10)]" style={{ clipPath: 'inset(-8px)' }}>
      <SceneRenderer tiles={sample(people)} scene={scene} mode="edit" asset={assetUrl} sources={sources} />
      <div ref={box} className="absolute inset-0" onPointerMove={move} onPointerUp={end} onPointerCancel={end} onPointerDown={() => onSelect(null)} onContextMenu={(e) => { e.preventDefault(); onMenu?.(null, e.clientX, e.clientY); }}>
        {[...scene.layers].filter((l) => l.visible && !AUDIO_ONLY.includes(l.type)).map((l) => (
          <div key={l.id} role="button" aria-label={`Select ${l.name}`} tabIndex={-1} onPointerDown={(e) => { if (e.button === 0) start(e, l, 'move'); else e.stopPropagation(); }} onContextMenu={(e) => { e.preventDefault(); e.stopPropagation(); onSelect(l.id); onMenu?.(l.id, e.clientX, e.clientY); }} className="absolute" style={{ left: `${l.x}%`, top: `${l.y}%`, width: `${l.w}%`, height: `${l.h}%`, transform: l.rotation ? `rotate(${l.rotation}deg)` : undefined, cursor: l.locked ? 'default' : 'move' }} />
        ))}
        {sel && (
          <div className={`pointer-events-none absolute outline outline-2 ${cropMode ? 'outline-[#FF3B1F]' : 'outline-[#C7F000]'}`} style={{ left: `${sel.x}%`, top: `${sel.y}%`, width: `${sel.w}%`, height: `${sel.h}%`, transform: sel.rotation ? `rotate(${sel.rotation}deg)` : undefined }}>
            {!sel.locked && HANDLES.map((h) => (
              <span key={h} onPointerDown={(e) => start(e, sel, h)} className="pointer-events-auto absolute h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-[3px] border-2 border-[#C7F000] bg-black" style={{ left: POS[h].left, top: POS[h].top, cursor: POS[h].cursor }} />
            ))}
          </div>
        )}
        {guides.x !== null && <div className="pointer-events-none absolute inset-y-0 w-px bg-[#FF3B1F]" style={{ left: `${guides.x}%` }} />}
        {guides.y !== null && <div className="pointer-events-none absolute inset-x-0 h-px bg-[#FF3B1F]" style={{ top: `${guides.y}%` }} />}
      </div>
    </div>
  );
}
