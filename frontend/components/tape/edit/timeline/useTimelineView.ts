'use client';

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { clampZoom, fitZoom, scrollForZoom } from '@/lib/edit/timeline';
import { PAD_X } from './geometry';

/**
 * The timeline's window onto the edit: zoom (pixels per second) and scroll.
 * It opens fitted to the whole edit and stays fitted as the edit changes
 * length, until the person zooms; "Fit" goes back to that. Cmd/Ctrl + wheel
 * zooms around the pointer (Premiere, CapCut, Figma); a plain wheel scrolls.
 */
/** Cmd/Ctrl + wheel zooms around the pointer (the listener must be able to cancel the browser's own zoom). */
function useWheelZoom(el: HTMLDivElement | null, zoomBy: (factor: number, anchorPx?: number) => void) {
  useEffect(() => {
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      zoomBy(Math.exp(-e.deltaY * 0.01), e.clientX - el.getBoundingClientRect().left);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [el, zoomBy]);
}

export function useTimelineView(total: number) {
  const scroller = useRef<HTMLDivElement | null>(null);
  // The scroller mounts after the player is ready; effects that need it wait for `node`.
  const [node, setNode] = useState<HTMLDivElement | null>(null);
  const attach = useCallback((el: HTMLDivElement | null) => { scroller.current = el; setNode(el); }, []);
  const [viewW, setViewW] = useState(0);
  const [zoom, setZoom] = useState<number | null>(null);
  // Where the view was when the clips were last rendered. It follows the real scroll position only in steps of half
  // a view (clips are rendered a full view to each side), so scrolling does not re-render on every frame.
  const [scrollLeft, setRendered] = useState(0);
  const setScrollLeft = useCallback((x: number) => setRendered((was) => (Math.abs(x - was) > Math.max(120, live.current.room / 2) ? x : was)), []);
  const pending = useRef<number | null>(null);
  const room = Math.max(1, viewW - PAD_X * 2);
  const pps = zoom === null ? fitZoom(room, total) : clampZoom(zoom, room, total);
  const live = useRef({ pps, room, total });
  live.current = { pps, room, total };

  useEffect(() => {
    if (!node) return;
    const ro = new ResizeObserver(([e]) => setViewW(e.contentRect.width));
    ro.observe(node);
    return () => ro.disconnect();
  }, [node]);

  /** Zoom to `next` px/s keeping the time under `anchorPx` (from the view's left edge; the middle when not given) still. */
  const zoomTo = useCallback((next: number, anchorPx?: number) => {
    const el = scroller.current;
    const { pps: from, room: r, total: len } = live.current;
    const to = clampZoom(next, r, len);
    if (!el || Math.abs(to - from) < 1e-6) return;
    const anchor = anchorPx ?? el.clientWidth / 2;
    pending.current = scrollForZoom(el.scrollLeft - PAD_X + anchor, 0, from, to) - anchor + PAD_X;
    setZoom(to);
  }, []);
  const zoomBy = useCallback((factor: number, anchorPx?: number) => zoomTo(live.current.pps * factor, anchorPx), [zoomTo]);
  const fit = useCallback(() => { pending.current = 0; setZoom(null); }, []);

  // The content's width changes with the zoom; the scroll position can only be set once it has.
  useLayoutEffect(() => {
    if (pending.current === null || !scroller.current) return;
    scroller.current.scrollLeft = Math.max(0, pending.current);
    pending.current = null;
  }, [pps]);

  useWheelZoom(node, zoomBy);

  /** The edited time under a screen x. */
  const timeAt = useCallback((clientX: number) => {
    const el = scroller.current;
    if (!el) return 0;
    const x = clientX - el.getBoundingClientRect().left + el.scrollLeft - PAD_X;
    return Math.min(live.current.total, Math.max(0, x / live.current.pps));
  }, []);

  return { scroller, attach, node, viewW, pps, scrollLeft, setScrollLeft, fitted: zoom === null, zoomTo, zoomBy, fit, timeAt, minPps: Math.min(fitZoom(room, total), pps) };
}

export type TimelineView = ReturnType<typeof useTimelineView>;
