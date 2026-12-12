'use client';

import { useSyncExternalStore } from 'react';
import type { PictureKind } from '@/lib/edit/pictureOps';
import type { ShapeMask } from '@/lib/edit/shapeMask';

/**
 * What the picture inspector (PicturePanel.tsx) asks of the preview, outside the document (nothing
 * here is saved or undone): whose picture is shown "before" (unadjusted), and which tool the
 * preview's tile answers to: pick something white (or a colour for the HSL secondary), drag the picture to reframe it, or drag a
 * punch-in's focus, or place a shape mask. PictureFrame.tsx reads it.
 */

export type PictureTool =
  | { kind: 'white'; personId: string; picture: PictureKind; src: string | null; onPick: (rgb: [number, number, number]) => void }
  | { kind: 'key'; personId: string; picture: PictureKind; src: string | null; onPick: (rgb: [number, number, number]) => void }
  | { kind: 'hue'; personId: string; picture: PictureKind; src: string | null; onPick: (rgb: [number, number, number]) => void }
  | { kind: 'frame'; personId: string; picture: PictureKind; src: string | null; onFocus: (fx: number, fy: number, done: boolean) => void }
  | { kind: 'punch'; personId: string; picture: PictureKind; src: string | null; zoomId: string; onFocus: (fx: number, fy: number, done: boolean) => void }
  | { kind: 'mask'; personId: string; picture: PictureKind; src: string | null; onChange: (mask: ShapeMask, done: boolean) => void };

/** `open`: the person whose picture inspector People shows (the timeline's Zoom row opens it). */
interface UiState { before: string | null; tool: PictureTool | null; open: string | null }

let state: UiState = { before: null, tool: null, open: null };
const listeners = new Set<() => void>();
const emit = () => { for (const l of listeners) l(); };

export const pictureUi = {
  get: (): UiState => state,
  setBefore(personId: string | null): void { state = { ...state, before: personId }; emit(); },
  setTool(tool: PictureTool | null): void { state = { ...state, tool }; emit(); },
  setOpen(open: string | null): void { state = { ...state, open }; emit(); },
  subscribe(fn: () => void): () => void { listeners.add(fn); return () => { listeners.delete(fn); }; },
};

export function usePictureUi(): UiState {
  return useSyncExternalStore(pictureUi.subscribe, pictureUi.get, pictureUi.get);
}
