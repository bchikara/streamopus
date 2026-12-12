'use client';

import { useSyncExternalStore } from 'react';

/**
 * What the overlay inspector asks of the preview, outside the document (nothing here is saved or undone): which
 * added layer shows its mask handles, and which keyed video waits for a click to pick its screen colour.
 * OverlayTools.tsx reads it.
 */

interface ToolState { mask: string | null; pick: string | null }
let state: ToolState = { mask: null, pick: null };
const listeners = new Set<() => void>();
const emit = () => { for (const l of listeners) l(); };

export const overlayTools = {
  get: (): ToolState => state,
  setMask(id: string | null): void { state = { mask: id, pick: null }; emit(); },
  setPick(id: string | null): void { state = { mask: null, pick: id }; emit(); },
  subscribe(fn: () => void): () => void { listeners.add(fn); return () => { listeners.delete(fn); }; },
};

export const useOverlayTools = (): ToolState => useSyncExternalStore(overlayTools.subscribe, overlayTools.get, overlayTools.get);

/** Where a point of an element showing a video with object-fit lands in the video, 0..1, or null outside the picture. */
export function pointInVideo(box: DOMRect, vw: number, vh: number, fit: string, x: number, y: number): { u: number; v: number } | null {
  if (!vw || !vh || box.width <= 0 || box.height <= 0) return null;
  const k = fit === 'contain' ? Math.min(box.width / vw, box.height / vh) : Math.max(box.width / vw, box.height / vh);
  const w = vw * k;
  const h = vh * k;
  const u = (x - box.left - (box.width - w) / 2) / w;
  const v = (y - box.top - (box.height - h) / 2) / h;
  return u < 0 || v < 0 || u > 1 || v > 1 ? null : { u, v };
}

/** The video's colour at (u, v) as '#rrggbb' (a 3x3 average, as the key reads), or null when it cannot be read. */
export function colourOfVideo(video: HTMLVideoElement, u: number, v: number): string | null {
  const w = video.videoWidth;
  const h = video.videoHeight;
  if (!w || !h) return null;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;
  try {
    ctx.drawImage(video, 0, 0, w, h);
    const x = Math.min(w - 2, Math.max(1, Math.round(u * w)));
    const y = Math.min(h - 2, Math.max(1, Math.round(v * h)));
    const d = ctx.getImageData(x - 1, y - 1, 3, 3).data;
    const avg = [0, 1, 2].map((ch) => { let s = 0; for (let i = 0; i < 9; i++) s += d[i * 4 + ch]; return Math.round(s / 9); });
    return `#${avg.map((n) => n.toString(16).padStart(2, '0')).join('')}`;
  } catch {
    return null;
  }
}
