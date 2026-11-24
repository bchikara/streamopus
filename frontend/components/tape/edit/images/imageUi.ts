'use client';

import { useSyncExternalStore } from 'react';
import { API_BASE_URL } from '@/lib/api-config';
import { clipLength, locate, spans, type EditClip, type EditDoc } from '@/lib/edit/doc';
import type { EditSource } from '@/lib/edit/api';
import type { Editor } from '../editor';

/**
 * Image clips in the editor (lib/edit/images.ts): which clip a command works on, and whether the preview
 * shows the Ken Burns boxes (iMovie's Start and End boxes over the whole picture). The boxes are a mode of
 * the preview, outside the document: nothing here is saved or undone.
 */

let editing: string | null = null;
const listeners = new Set<() => void>();

export const imageUi = {
  get: (): string | null => editing,
  /** Shows the Start and End boxes for this clip (null hides them). */
  edit(clipId: string | null): void { editing = clipId; for (const l of listeners) l(); },
  subscribe(fn: () => void): () => void { listeners.add(fn); return () => { listeners.delete(fn); }; },
};

export const useEditingImage = (): string | null => useSyncExternalStore(imageUi.subscribe, imageUi.get, () => null);

export const stillUrl = (still: NonNullable<EditSource['still']>) => `${API_BASE_URL}${still.url}`;

export interface ImageTarget { clip: EditClip; index: number; from: number; len: number; source: EditSource; still: NonNullable<EditSource['still']> }

/** An image clip and where it plays, or null when the clip is not one (or its picture is not loaded yet). */
export function imageClipOf(editor: Editor, doc: EditDoc, clipId: string): ImageTarget | null {
  const span = spans(doc).find((s) => s.clip.id === clipId);
  if (!span) return null;
  const here = editor.sources.at(span.clip.start);
  const still = here.source?.still;
  return still && here.source ? { clip: span.clip, index: span.index, from: span.from, len: clipLength(span.clip), source: here.source, still } : null;
}

/** The image clip the tools work on: the selected clip, else the clip under the playhead. */
export function imageTarget(editor: Editor): ImageTarget | null {
  const { selection, store, player } = editor;
  const doc = store.doc;
  const id = selection?.kind === 'clip' ? selection.id : locate(doc, player.time)?.clip.id;
  return id ? imageClipOf(editor, doc, id) : null;
}

const cache = new Map<string, HTMLImageElement>();
/** One element per picture, for drawing on a canvas (transitions); starts loading on first use. */
export function stillImage(url: string): HTMLImageElement {
  let img = cache.get(url);
  if (!img) {
    // Drawn only (never read back), so a picture from the API's origin needs no CORS.
    img = new Image();
    img.src = url;
    cache.set(url, img);
  }
  return img;
}
