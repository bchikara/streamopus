'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

/**
 * Drag handles between docks (Streamlabs' layout, Figma's panels): drag to
 * resize, double-click to reset, arrow keys for keyboard users. Sizes are
 * remembered per browser, like any editor's workspace.
 */

export function useStoredSize(key: string, initial: number, min: number, max: number) {
  const [size, setSize] = useState(initial);
  useEffect(() => {
    try { const v = Number(localStorage.getItem(`cue.editor.${key}`)); if (v) setSize(Math.min(max, Math.max(min, v))); } catch { /* storage unavailable */ }
  }, [key, min, max]);
  const set = useCallback((v: number) => {
    const c = Math.min(max, Math.max(min, v));
    setSize(c);
    try { localStorage.setItem(`cue.editor.${key}`, String(Math.round(c))); } catch { /* storage unavailable */ }
  }, [key, min, max]);
  return [size, set, () => set(initial)] as const;
}

export function Splitter({ axis, label, size, onSize, onReset, invert = false }: {
  /** 'x' resizes a width (vertical bar), 'y' a height (horizontal bar). */
  axis: 'x' | 'y'; label: string; size: number; onSize: (v: number) => void; onReset: () => void;
  /** True when dragging towards the start makes the panel bigger (a panel on the right or bottom). */
  invert?: boolean;
}) {
  const start = useRef<{ p: number; size: number } | null>(null);
  const sign = invert ? -1 : 1;
  return (
    <div role="separator" aria-orientation={axis === 'x' ? 'vertical' : 'horizontal'} aria-label={label} aria-valuenow={Math.round(size)} aria-valuetext={`${Math.round(size)} pixels`} tabIndex={0}
      onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); start.current = { p: axis === 'x' ? e.clientX : e.clientY, size }; }}
      onPointerMove={(e) => { const s = start.current; if (s) onSize(s.size + sign * ((axis === 'x' ? e.clientX : e.clientY) - s.p)); }}
      onPointerUp={() => { start.current = null; }}
      onDoubleClick={onReset}
      onKeyDown={(e) => {
        const step = e.shiftKey ? 40 : 10;
        if ((axis === 'x' && e.key === 'ArrowLeft') || (axis === 'y' && e.key === 'ArrowUp')) { e.preventDefault(); onSize(size - sign * step); }
        if ((axis === 'x' && e.key === 'ArrowRight') || (axis === 'y' && e.key === 'ArrowDown')) { e.preventDefault(); onSize(size + sign * step); }
      }}
      className={`group relative z-10 shrink-0 touch-none outline-none ${axis === 'x' ? 'w-1.5 cursor-col-resize' : 'h-1.5 cursor-row-resize'}`}>
      <span className={`absolute rounded-full bg-transparent transition-colors group-hover:bg-[#C9CDD2] group-focus-visible:bg-black group-active:bg-black ${axis === 'x' ? 'inset-y-0 left-[2px] w-[2px]' : 'inset-x-0 top-[2px] h-[2px]'}`} />
      {axis === 'y' && <span className="absolute left-1/2 top-0 h-1 w-8 -translate-x-1/2 rounded-full bg-[#C9CDD2]" />}
    </div>
  );
}
