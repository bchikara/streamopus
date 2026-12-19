/**
 * Things added on top of an edit (images, video, text, shapes, widgets): the
 * pure rules for `doc.overlays`. Each overlay is a stage layer shown between
 * two SOURCE times, so it follows the content it was put on when cuts are
 * made earlier (lib/edit/anchor.ts). A cut through part of it makes it
 * shorter; a cut over all of it hides it, and bringing the cut back shows it
 * again: the overlay itself is never changed by a cut. Later in the list is
 * drawn on top, as in a scene.
 * Checked by lib/edit/__checks__/compose.check.mjs.
 */

import type { Layer } from '@/lib/stage/scene';
import { editedToSource, locate, rangeAt, round3, totalLength, MIN_CLIP_SEC, type EditDoc, type EditFormat, type EditOverlay } from './doc';
import { pieces, sourceEndAt, type Piece } from './anchor';
import { isReversed, speedOf } from './clipTime';
import { isTitle, refitTitle } from './titles';

const EPS = 0.0005;
/** How long a new overlay stays unless it has a length of its own (Camtasia's default; a lower third reads in about this long). */
export const DEFAULT_OVERLAY_SEC = 5;
const SIZE: Record<EditFormat, { w: number; h: number }> = { landscape: { w: 1920, h: 1080 }, portrait: { w: 1080, h: 1920 }, square: { w: 1080, h: 1080 } };

let counter = 0;
export const newOverlayId = () => `o${Date.now().toString(36)}${(counter++).toString(36)}`;

export const overlayPieces = (doc: EditDoc, o: EditOverlay): Piece[] => pieces(doc, o.start, o.end);
/** Shown from the first to the last moment of the take. */
export const isWholeEdit = (o: EditOverlay, duration: number) => o.start <= 0.001 && o.end >= duration - 0.05;

/** The overlays on screen at an EDITED time, bottom first. */
export function overlaysAt(doc: EditDoc, edited: number): EditOverlay[] {
  const pos = locate(doc, edited);
  if (!pos) return [];
  const atEnd = edited >= totalLength(doc) - EPS;
  return doc.overlays.filter((o) => o.layer.visible && pos.source >= o.start - EPS && (pos.source < o.end - EPS || (atEnd && pos.source <= o.end + EPS)));
}

/**
 * How many seconds of an overlay have been shown at an EDITED time: what a
 * video overlay's own position, a countdown or a slideshow run on. It counts
 * only the kept parts, so a cut under a video overlay does not make it jump.
 * Null when the overlay is not on screen then.
 */
export function overlayClock(doc: EditDoc, o: EditOverlay, edited: number): number | null {
  let before = 0;
  for (const p of overlayPieces(doc, o)) {
    if (edited >= p.from - EPS && edited <= p.to + EPS) return Math.max(0, before + (edited - p.from));
    before += p.to - p.from;
  }
  return null;
}

function span(doc: EditDoc, edited: number, length: number, duration: number): { start: number; end: number } {
  const total = totalLength(doc);
  const from = Math.min(Math.max(0, edited), Math.max(0, total - MIN_CLIP_SEC));
  const start = editedToSource(doc, from);
  let end = sourceEndAt(doc, Math.min(total, from + Math.max(MIN_CLIP_SEC, length)));
  // A reversed clip plays its source backwards: what is seen after the playhead is the source before it.
  const here = locate(doc, from)?.clip;
  const back = here && isReversed(here) ? Math.max(here.start, start - length * speedOf(here)) : null;
  if (back !== null && start - back >= MIN_CLIP_SEC) return { start: round3(back), end: round3(start) };
  // Clips played out of take order: the end would land before the start, so it stays inside the clip it began in.
  if (end - start < MIN_CLIP_SEC) end = Math.min(here?.end ?? duration, start + length);
  if (end - start < MIN_CLIP_SEC) end = start + MIN_CLIP_SEC;
  // Held inside the source it starts in (the take, or an added source on its own slot).
  return { start: round3(Math.max(0, start)), end: round3(Math.min(rangeAt(doc, duration, start).end, end)) };
}

/** Puts a layer on the edit starting at an EDITED time, for `length` seconds of what is kept. */
export function addOverlay(doc: EditDoc, layer: Layer, edited: number, length: number, duration: number): { doc: EditDoc; id: string } {
  const id = newOverlayId();
  const overlay: EditOverlay = { id, ...span(doc, edited, length, duration), layer: { ...layer, id } };
  return { doc: { ...doc, overlays: [...doc.overlays, overlay] }, id };
}

const replace = (doc: EditDoc, id: string, fn: (o: EditOverlay) => EditOverlay | null): EditDoc | null => {
  const at = doc.overlays.findIndex((o) => o.id === id);
  const next = at < 0 ? null : fn(doc.overlays[at]);
  if (!next || JSON.stringify(next) === JSON.stringify(doc.overlays[at])) return null;
  return { ...doc, overlays: doc.overlays.map((o, i) => (i === at ? next : o)) };
};

/** Moves an overlay so it starts at an EDITED time, keeping how long it is seen for. */
export function moveOverlay(doc: EditDoc, id: string, edited: number, duration: number): EditDoc | null {
  return replace(doc, id, (o) => {
    const seen = overlayPieces(doc, o).reduce((sum, p) => sum + (p.to - p.from), 0) || o.end - o.start;
    const from = Math.min(Math.max(0, edited), Math.max(0, totalLength(doc) - seen));
    return { ...o, ...span(doc, from, seen, duration) };
  });
}

/** Moves one end of an overlay to an EDITED time. */
export function trimOverlay(doc: EditDoc, id: string, edge: 'start' | 'end', edited: number): EditDoc | null {
  return replace(doc, id, (o) => {
    const at = edge === 'start' ? Math.min(editedToSource(doc, edited), o.end - MIN_CLIP_SEC) : Math.max(sourceEndAt(doc, edited), o.start + MIN_CLIP_SEC);
    return { ...o, [edge]: round3(at) };
  });
}

/** Sets an overlay's span in SOURCE seconds (the whole edit: 0 to the take's length). */
export function setOverlaySpan(doc: EditDoc, id: string, start: number, end: number, duration: number): EditDoc | null {
  const a = round3(Math.max(0, Math.min(start, duration - MIN_CLIP_SEC)));
  const b = round3(Math.min(duration, Math.max(end, a + MIN_CLIP_SEC)));
  return replace(doc, id, (o) => ({ ...o, start: a, end: b }));
}

/** Changes an overlay's layer; `props` are merged into the ones it has. */
export function patchOverlay(doc: EditDoc, id: string, patch: Partial<Layer>): EditDoc | null {
  return replace(doc, id, (o) => ({ ...o, layer: { ...o.layer, ...patch, id: o.layer.id, props: { ...o.layer.props, ...(patch.props ?? {}) } } }));
}

export function removeOverlay(doc: EditDoc, id: string): EditDoc | null {
  return doc.overlays.some((o) => o.id === id) ? { ...doc, overlays: doc.overlays.filter((o) => o.id !== id) } : null;
}

/** A copy of an overlay, at the same time (or starting at an EDITED time), a little down and right so both can be seen. */
export function copyOverlay(doc: EditDoc, source: EditOverlay, duration: number, edited?: number): { doc: EditDoc; id: string } {
  const id = newOverlayId();
  const layer: Layer = { ...source.layer, id, x: source.layer.x + 2, y: source.layer.y + 2, crop: { ...source.layer.crop }, props: { ...source.layer.props } };
  const times = edited === undefined ? { start: source.start, end: source.end } : span(doc, edited, source.end - source.start, duration);
  return { doc: { ...doc, overlays: [...doc.overlays, { id, ...times, layer }] }, id };
}

export type OrderMove = 'front' | 'forward' | 'backward' | 'back';
/** Changes what an overlay is drawn above. */
export function reorderOverlay(doc: EditDoc, id: string, move: OrderMove): EditDoc | null {
  const from = doc.overlays.findIndex((o) => o.id === id);
  if (from < 0) return null;
  const rest = doc.overlays.filter((o) => o.id !== id);
  const to = move === 'front' ? rest.length : move === 'back' ? 0 : Math.max(0, Math.min(rest.length, from + (move === 'forward' ? 1 : -1)));
  if (to === from) return null;
  rest.splice(to, 0, doc.overlays[from]);
  return { ...doc, overlays: rest };
}

/**
 * Timeline lanes: which row each block goes in so that blocks sharing a
 * moment sit on different rows. The top-most overlay takes the top row.
 */
export function laneOf(blocks: ReadonlyArray<{ id: string; from: number; to: number }>): { lanes: Map<string, number>; count: number } {
  const rows: Array<Array<{ from: number; to: number }>> = [];
  const lanes = new Map<string, number>();
  for (const b of [...blocks].reverse()) {
    let lane = lanes.get(b.id);
    if (lane === undefined) {
      lane = 0;
      while ((rows[lane] ?? []).some((x) => b.from < x.to - EPS && b.to > x.from + EPS)) lane++;
      lanes.set(b.id, lane);
    }
    (rows[lane] ??= []).push({ from: b.from, to: b.to });
  }
  return { lanes, count: rows.length };
}

/**
 * A layer placed for one canvas, moved to another: it keeps its share of the
 * width, its shape in pixels and where its middle sits, so a lower third
 * stays a lower third on 9:16. A layer that filled the canvas still does.
 */
export function refitLayer(layer: Layer, from: EditFormat, to: EditFormat): Layer {
  if (from === to) return layer;
  if (layer.x <= 1 && layer.y <= 1 && layer.w >= 98 && layer.h >= 98) return layer;
  const h = Math.min(300, layer.h * (SIZE[from].h / SIZE[from].w) * (SIZE[to].w / SIZE[to].h));
  const middle = layer.y + layer.h / 2;
  const inside = layer.y >= 0 && layer.y + layer.h <= 100 && h <= 100;
  const y = inside ? Math.min(100 - h, Math.max(0, middle - h / 2)) : middle - h / 2;
  return { ...layer, y: round3(y), h: round3(h) };
}

/** The edit on another canvas: every overlay is re-placed for it (a title template inside that canvas's safe area, lib/edit/titles.ts). */
export function withFormat(doc: EditDoc, format: EditFormat): EditDoc {
  if (doc.format === format) return doc;
  return { ...doc, format, overlays: doc.overlays.map((o) => ({ ...o, layer: isTitle(o.layer) ? refitTitle(o.layer, doc.format, format) : refitLayer(o.layer, doc.format, format) })) };
}
