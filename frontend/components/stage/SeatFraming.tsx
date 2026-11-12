'use client';

import { useEffect, useRef, useState, type PointerEvent } from 'react';
import type { SeatLook } from '@/lib/studio/routing';

/**
 * One person's framing in the stream. Patterns: Google Meet's "Show my full
 * video" (Fit shows the whole picture, Fill crops to the tile) and Riverside's
 * per-speaker crop (move the focus so a head that sits off-centre stays in
 * frame). The focus pad sends on release, so dragging never floods the room.
 */

const FIT_OPTIONS: Array<{ value: SeatLook['fit']; label: string; hint: string }> = [
  { value: 'fill', label: 'Fill', hint: 'Crop to fill the seat' },
  { value: 'fit', label: 'Fit', hint: 'Show the whole video' },
];

export function SeatFraming({ name, look, onChange, onDone }: { name: string; look: SeatLook; onChange: (look: SeatLook) => void; onDone: () => void }) {
  const [focus, setFocus] = useState({ fx: look.fx, fy: look.fy });
  const pad = useRef<HTMLDivElement>(null);
  const dragging = useRef(false);
  useEffect(() => { if (!dragging.current) setFocus({ fx: look.fx, fy: look.fy }); }, [look.fx, look.fy]);

  const at = (e: PointerEvent<HTMLDivElement>) => {
    const r = pad.current?.getBoundingClientRect();
    if (!r) return focus;
    const pct = (v: number) => Math.round(Math.min(100, Math.max(0, v * 100)));
    return { fx: pct((e.clientX - r.left) / r.width), fy: pct((e.clientY - r.top) / r.height) };
  };
  const crop = look.fit === 'fill';

  return (
    <div className="space-y-3 rounded-cue border border-white/[0.08] bg-white/[0.03] p-3">
      <div className="flex items-center justify-between">
        <p className="text-xs font-semibold text-cue-text">Framing: {name}</p>
        <button type="button" onClick={onDone} className="rounded-full px-2 py-0.5 text-xs text-cue-muted hover:text-cue-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cue-lime/50">Done</button>
      </div>
      <div role="radiogroup" aria-label="How this person fills their seat" className="grid grid-cols-2 gap-1 rounded-full bg-white/[0.05] p-1">
        {FIT_OPTIONS.map((o) => (
          <button key={o.value} type="button" role="radio" aria-checked={look.fit === o.value} title={o.hint}
            onClick={() => onChange({ ...look, ...focus, fit: o.value })}
            className={`rounded-full py-1 text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cue-lime/50 ${look.fit === o.value ? 'bg-cue-lime text-cue-bg' : 'text-cue-muted hover:text-cue-text'}`}>
            {o.label}
          </button>
        ))}
      </div>
      <div className={crop ? '' : 'pointer-events-none opacity-40'} aria-disabled={!crop}>
        <p className="mb-1.5 text-xs text-cue-muted">{crop ? 'Focus: click or drag to keep their face in frame' : 'Focus applies to Fill'}</p>
        <div
          ref={pad}
          role="slider"
          tabIndex={crop ? 0 : -1}
          aria-label="Crop focus"
          aria-valuetext={`${focus.fx}% across, ${focus.fy}% down`}
          aria-valuenow={focus.fx}
          className="relative aspect-video w-full cursor-crosshair touch-none rounded-cue border border-white/[0.1] bg-[linear-gradient(to_right,rgba(255,255,255,0.06)_1px,transparent_1px),linear-gradient(to_bottom,rgba(255,255,255,0.06)_1px,transparent_1px)] bg-[length:33.333%_33.333%] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cue-lime/50"
          onPointerDown={(e) => { dragging.current = true; e.currentTarget.setPointerCapture(e.pointerId); setFocus(at(e)); }}
          onPointerMove={(e) => { if (dragging.current) setFocus(at(e)); }}
          onPointerUp={(e) => { dragging.current = false; const f = at(e); setFocus(f); onChange({ ...look, ...f }); }}
          onKeyDown={(e) => {
            const step = e.shiftKey ? 10 : 2;
            const d = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[e.key];
            if (!d) return;
            e.preventDefault();
            const f = { fx: Math.min(100, Math.max(0, focus.fx + d[0])), fy: Math.min(100, Math.max(0, focus.fy + d[1])) };
            setFocus(f); onChange({ ...look, ...f });
          }}
        >
          <span className="pointer-events-none absolute h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-cue-bg bg-cue-lime" style={{ left: `${focus.fx}%`, top: `${focus.fy}%` }} />
        </div>
        <button type="button" onClick={() => { setFocus({ fx: 50, fy: 50 }); onChange({ ...look, fx: 50, fy: 50 }); }}
          className="mt-1.5 text-xs text-cue-muted underline-offset-2 hover:text-cue-text hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cue-lime/50">Centre</button>
      </div>
    </div>
  );
}
