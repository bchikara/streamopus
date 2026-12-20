'use client';

import { useSyncExternalStore } from 'react';

/**
 * Drawing on the frame for a comment (tracker collab-frame-annotations;
 * Frame.io's and Ziflow's annotation tools). Shapes are vectors in frame
 * fractions (0..1), mirrored by backend utils/annotations.ts, which checks
 * and caps them again. One small store per page joins the composer (tools,
 * the drawing in progress) with the layer drawn over the player (the editor's
 * Preview overlay, the review page's player), and shows a comment's drawing
 * when it is opened until the player plays again.
 */

export type AnnotationTool = 'arrow' | 'box' | 'pen';
export type AnnotationColour = 'red' | 'lime' | 'yellow' | 'blue' | 'white';
export interface Shape { t: AnnotationTool; c: AnnotationColour; p: number[] }

export const TOOLS: Array<{ id: AnnotationTool; label: string }> = [{ id: 'arrow', label: 'Arrow' }, { id: 'box', label: 'Box' }, { id: 'pen', label: 'Draw freehand' }];
/** Red first: what reviewers reach for. Colours read on dark and bright frames alike. */
export const COLOURS: Record<AnnotationColour, string> = { red: '#FF3B1F', lime: '#C7F000', yellow: '#FFD400', blue: '#3B82F6', white: '#FFFFFF' };
export const MAX_SHAPES = 20;
export const MAX_PEN_POINTS = 200;

export interface DrawState {
  drawing: boolean; tool: AnnotationTool; colour: AnnotationColour;
  /** The drawing being made for the next comment. */
  shapes: Shape[];
  /** An opened comment's drawing, shown until the player plays. */
  shown: Shape[] | null;
}

let state: DrawState = { drawing: false, tool: 'arrow', colour: 'red', shapes: [], shown: null };
const listeners = new Set<() => void>();
const set = (patch: Partial<DrawState>) => { state = { ...state, ...patch }; for (const l of listeners) l(); };

export const draw = {
  start: () => set({ drawing: true, shown: null }),
  stop: () => set({ drawing: false }),
  tool: (tool: AnnotationTool) => set({ tool }),
  colour: (colour: AnnotationColour) => set({ colour }),
  add: (s: Shape) => { if (state.shapes.length < MAX_SHAPES) set({ shapes: [...state.shapes, s] }); },
  undo: () => set({ shapes: state.shapes.slice(0, -1) }),
  /** After a comment is sent or cancelled. */
  reset: () => set({ drawing: false, shapes: [] }),
  show: (shapes: Shape[] | undefined) => set({ shown: shapes?.length ? shapes : null }),
  hide: () => { if (state.shown) set({ shown: null }); },
  get: (): DrawState => state,
};

export function useDraw(): DrawState {
  return useSyncExternalStore((cb) => { listeners.add(cb); return () => listeners.delete(cb); }, () => state, () => state);
}

const clamp = (n: number) => Math.min(1, Math.max(0, Math.round(n * 10_000) / 10_000));

/** A pointer position as frame fractions of `rect`. */
export const toFrame = (x: number, y: number, rect: { left: number; top: number; width: number; height: number }): [number, number] =>
  [clamp((x - rect.left) / Math.max(1, rect.width)), clamp((y - rect.top) / Math.max(1, rect.height))];

/** Thins a freehand line to at most MAX_PEN_POINTS points (keeps the ends). */
export function thin(p: number[]): number[] {
  const n = p.length / 2;
  if (n <= MAX_PEN_POINTS) return p;
  const out: number[] = [];
  for (let i = 0; i < MAX_PEN_POINTS; i++) {
    const k = Math.round((i * (n - 1)) / (MAX_PEN_POINTS - 1));
    out.push(p[2 * k], p[2 * k + 1]);
  }
  return out;
}

/** The two short strokes of an arrow head at (x2, y2), in a w x h box. */
export function arrowHead(p: number[], w: number, h: number): string {
  const [x1, y1, x2, y2] = [p[0] * w, p[1] * h, p[2] * w, p[3] * h];
  const a = Math.atan2(y2 - y1, x2 - x1);
  const len = Math.max(10, Math.min(24, Math.hypot(x2 - x1, y2 - y1) / 4));
  const wing = (d: number) => `${x2 - len * Math.cos(a + d)},${y2 - len * Math.sin(a + d)}`;
  return `M${wing(0.5)} L${x2},${y2} L${wing(-0.5)}`;
}

/** A freehand line as an SVG path in a w x h box. */
export function penPath(p: number[], w: number, h: number): string {
  let d = '';
  for (let i = 0; i < p.length; i += 2) d += `${i ? 'L' : 'M'}${p[i] * w},${p[i + 1] * h} `;
  return d.trim();
}

export interface Rect { left: number; top: number; width: number; height: number }

/**
 * Where the picture actually is inside a video element of `box` size, for its
 * natural size and CSS object-fit, so drawings land on the frame and not on
 * the letterbox bars (a 9:16 or 4:3 file in a 16:9 player). `contain` (the
 * browser's default for video) fits inside and centres; `cover` fills and
 * crops (the rect is larger than the box); `fill` stretches; `none` keeps the
 * natural size centred; `scale-down` is the smaller of none and contain.
 * Unknown natural size: the whole box.
 */
export function contentRect(boxW: number, boxH: number, natW: number, natH: number, fit = 'contain'): Rect {
  if (!(natW > 0 && natH > 0 && boxW > 0 && boxH > 0) || fit === 'fill') return { left: 0, top: 0, width: boxW, height: boxH };
  const contain = Math.min(boxW / natW, boxH / natH);
  const scale = fit === 'cover' ? Math.max(boxW / natW, boxH / natH) : fit === 'none' ? 1 : fit === 'scale-down' ? Math.min(1, contain) : contain;
  const width = natW * scale;
  const height = natH * scale;
  return { left: (boxW - width) / 2, top: (boxH - height) / 2, width, height };
}
