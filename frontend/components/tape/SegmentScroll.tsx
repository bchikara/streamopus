'use client';

import { useEffect } from 'react';

/**
 * Keeps the picked choice of a SEGMENTED row (components/tape/ui.ts, `.tape-seg` in globals.css) in view. The row
 * never wraps inside its pill: when it does not fit it scrolls sideways with faded edges (iOS's scrolling segmented
 * control, YouTube's chip bar). Any change to a choice's aria-checked/pressed/selected (a click, the arrow keys, a
 * detected browser picked after load) scrolls that row just enough to show it, without moving the page. Mounted
 * once by RootProvider.
 */
export function SegmentScroll() {
  useEffect(() => {
    const reveal = (el: Element) => {
      const row = el.closest('.tape-seg');
      if (!(row instanceof HTMLElement) || row.scrollWidth <= row.clientWidth) return;
      const r = el.getBoundingClientRect();
      const box = row.getBoundingClientRect();
      const pad = 24;
      if (r.left < box.left + pad) row.scrollLeft -= box.left + pad - r.left;
      else if (r.right > box.right - pad) row.scrollLeft += r.right - (box.right - pad);
    };
    const picked = (el: Element) => ['aria-checked', 'aria-pressed', 'aria-selected'].some((a) => el.getAttribute(a) === 'true');
    const seen = new MutationObserver((list) => {
      for (const m of list) if (m.target instanceof Element && picked(m.target)) reveal(m.target);
    });
    seen.observe(document.body, { subtree: true, attributes: true, attributeFilter: ['aria-checked', 'aria-pressed', 'aria-selected'] });
    // A row drawn with its choice already past the edge.
    const first = window.setTimeout(() => {
      document.querySelectorAll('.tape-seg').forEach((row) => { const on = Array.from(row.children).find(picked); if (on) reveal(on); });
    }, 300);
    return () => { seen.disconnect(); window.clearTimeout(first); };
  }, []);
  return null;
}
