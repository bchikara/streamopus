import { spans, type EditDoc, type Span } from '@/lib/edit/doc';

/** Shared measurements of the timeline, in CSS pixels. */
export const GUTTER_W = 136;
export const RULER_H = 26;
/** The strip under the ruler holding markers and chapters. */
export const PIN_H = 20;
/** The strip at the top of a clip that is dragged to reorder it. */
export const GRIP_H = 16;
/** Room before 0:00 and after the end, so the playhead and the last edge are never clipped. */
export const PAD_X = 14;
export const TRACK_TOP = RULER_H + PIN_H;

export const laneHeight = (people: number) => (people <= 2 ? 44 : people <= 4 ? 34 : 26);

/** While a clip's start is dragged, it and everything after it are drawn shifted, so the edge stays under the pointer. */
export interface Ghost { id: string; sec: number }

export interface Block { span: Span; x: number; w: number }

/** Where each clip is drawn, in pixels of the timeline's content. */
export function blocksOf(doc: EditDoc, pxPerSec: number, ghost: Ghost | null): Block[] {
  const all = spans(doc);
  const from = ghost ? all.findIndex((s) => s.clip.id === ghost.id) : -1;
  return all.map((span, i) => ({ span, x: PAD_X + (span.from + (from >= 0 && i >= from && ghost ? ghost.sec : 0)) * pxPerSec, w: (span.to - span.from) * pxPerSec }));
}
