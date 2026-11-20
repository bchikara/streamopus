'use client';

import { useCallback, useEffect, useMemo, useReducer, useRef, useState, type RefObject } from 'react';

/**
 * Only the rows near the viewport are in the page, so a two-hour transcript
 * scrolls like a short one. Rows have different heights (text wraps): each
 * starts from an estimate and is measured once it is shown; a row above the
 * viewport that turns out taller or shorter moves the scroll position by the
 * difference, so the text being read never jumps.
 */

const OVERSCAN_PX = 500;

interface Store { heights: Float64Array; offsets: Float64Array }

function build(count: number, estimate: (i: number) => number): Store {
  const heights = new Float64Array(count);
  for (let i = 0; i < count; i++) heights[i] = estimate(i);
  const store = { heights, offsets: new Float64Array(count + 1) };
  reflow(store, 0);
  return store;
}

function reflow(store: Store, from: number): void {
  for (let i = from; i < store.heights.length; i++) store.offsets[i + 1] = store.offsets[i] + store.heights[i];
}

/** The last row starting at or before `y`. */
function rowAt(offsets: Float64Array, y: number): number {
  let lo = 0;
  let hi = offsets.length - 2;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (offsets[mid] <= y) lo = mid; else hi = mid - 1;
  }
  return Math.max(0, lo);
}

export interface VirtualRows {
  scroller: RefObject<HTMLDivElement | null>;
  total: number;
  first: number;
  last: number;
  top: (i: number) => number;
  /** Ref callback for a row element (it must carry data-row). */
  measure: (el: HTMLElement | null) => void;
  onScroll: () => void;
  /** Width of the scroller, for estimating how text wraps. */
  width: number;
}

export function useVirtualRows(count: number, estimate: (i: number, width: number) => number): VirtualRows {
  const scroller = useRef<HTMLDivElement | null>(null);
  const [view, setView] = useState({ top: 0, height: 600, width: 300 });
  const [, bump] = useReducer((n: number) => n + 1, 0);
  const store = useMemo(() => build(count, (i) => estimate(i, view.width)), [count, estimate, view.width]);

  const onScroll = useCallback(() => {
    const el = scroller.current;
    if (el) setView((v) => (v.top === el.scrollTop && v.height === el.clientHeight && v.width === el.clientWidth ? v : { top: el.scrollTop, height: el.clientHeight, width: el.clientWidth }));
  }, []);

  const live = useRef(store);
  live.current = store;
  const observer = useRef<ResizeObserver | null>(null);
  const onResize = useCallback((entries: ResizeObserverEntry[]) => {
    const s = live.current;
    const el = scroller.current;
    let lowest = -1;
    let shift = 0;
    for (const entry of entries) {
      const target = entry.target as HTMLElement;
      if (target === el) { onScroll(); continue; }
      const i = Number(target.dataset.row);
      const h = target.offsetHeight;
      if (!(i >= 0 && i < s.heights.length) || h === 0 || Math.abs(h - s.heights[i]) < 0.5) continue;
      if (el && s.offsets[i] + s.heights[i] <= el.scrollTop) shift += h - s.heights[i];
      s.heights[i] = h;
      lowest = lowest < 0 ? i : Math.min(lowest, i);
    }
    if (lowest < 0) return;
    reflow(s, lowest);
    if (el && shift !== 0) el.scrollTop += shift;
    bump();
  }, [onScroll]);
  /** Made on first use: rows are attached before any effect runs. */
  const watch = useCallback(() => (observer.current ??= new ResizeObserver(onResize)), [onResize]);
  useEffect(() => {
    if (scroller.current) watch().observe(scroller.current);
    onScroll();
    return () => { observer.current?.disconnect(); observer.current = null; };
  }, [onScroll, watch]);

  const seen = useRef(new Set<HTMLElement>());
  const measure = useCallback((el: HTMLElement | null) => {
    if (el) { seen.current.add(el); watch().observe(el); return; }
    for (const old of seen.current) if (!old.isConnected) { observer.current?.unobserve(old); seen.current.delete(old); }
  }, [watch]);

  const first = count ? rowAt(store.offsets, view.top - OVERSCAN_PX) : 0;
  const last = count ? rowAt(store.offsets, view.top + view.height + OVERSCAN_PX) : -1;
  const top = useCallback((i: number) => store.offsets[Math.max(0, Math.min(i, store.heights.length))], [store]);
  return { scroller, total: store.offsets[count] ?? 0, first, last, top, measure, onScroll, width: view.width };
}
