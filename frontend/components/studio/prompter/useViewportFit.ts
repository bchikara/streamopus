'use client';

import { useEffect, useState, type RefObject } from 'react';

/** The prompter's distance from the top of the screen (Teleprompter's `top-[64px]`) and the gap kept under it. */
const TOP_PX = 64;
const BOTTOM_GAP_PX = 12;
const MIN_SCRIPT_PX = 80;

/**
 * The tallest the script window may be so the whole prompter (header, script,
 * controls) stays on screen. A phone held sideways (844x390) has about 390 px
 * of visual viewport, less with the browser bar or keyboard showing, so the
 * remembered 160-560 px height alone ran past the bottom. Reads the visual
 * viewport (what is actually visible) and the prompter's own chrome, and
 * follows both as they change. Null until measured, or while closed.
 */
export function useViewportFit(open: boolean, section: RefObject<HTMLElement | null>, box: RefObject<HTMLElement | null>): number | null {
  const [cap, setCap] = useState<number | null>(null);

  useEffect(() => {
    if (!open) { setCap(null); return; }
    const vv = window.visualViewport;
    const measure = () => {
      const s = section.current; const b = box.current;
      if (!s || !b) return;
      const visible = vv ? vv.height : window.innerHeight;
      const chrome = Math.max(0, s.offsetHeight - b.offsetHeight);
      const next = Math.max(MIN_SCRIPT_PX, Math.floor(visible - TOP_PX - BOTTOM_GAP_PX - chrome));
      setCap((prev) => (prev === next ? prev : next));
    };
    measure();
    const ro = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    if (ro && section.current) ro.observe(section.current);
    vv?.addEventListener('resize', measure);
    window.addEventListener('resize', measure);
    return () => {
      ro?.disconnect();
      vv?.removeEventListener('resize', measure);
      window.removeEventListener('resize', measure);
    };
  }, [open, section, box]);

  return cap;
}
