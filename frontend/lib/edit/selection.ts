/**
 * Picking several things on the timeline at once: the pure maths behind
 * Shift-click (a stretch), Cmd/Ctrl-click (add or take away one) and a
 * marquee dragged over empty space (everything it touches).
 *
 * Same gestures as Final Cut and Premiere (Cmd-click toggles, drag a box on
 * empty space) and CapCut/Clipchamp (Ctrl-click, box select); Descript users
 * asked for exactly this ("select multiple clips in the timeline", 161 votes).
 * One item picked is an ordinary selection, so every panel that shows one
 * clip, overlay or sound keeps working; two or more are `{ kind: 'many' }`.
 * Checked by lib/edit/__checks__/timeline-workflow.check.mjs.
 */

import { spans, type EditDoc } from './doc';
import { overlayPieces } from './overlays';
import { isParked, soundEnd } from './sounds';

export type ItemKind = 'clip' | 'overlay' | 'sound' | 'marker';
export interface Item { kind: ItemKind; id: string }
export type Picked = Item | { kind: 'many'; items: Item[] } | null;
/** Anything with a kind, as the editor's selection is. */
type AnySelection = { kind: string; id?: string; items?: ReadonlyArray<Item> } | null;

const KINDS: ReadonlyArray<string> = ['clip', 'overlay', 'sound', 'marker'];
export const sameItem = (a: Item, b: Item) => a.kind === b.kind && a.id === b.id;
export const hasItem = (items: ReadonlyArray<Item>, item: Item) => items.some((x) => sameItem(x, item));

/** The items a selection holds (none for a range, a layout section or a cut). */
export function itemsOf(sel: AnySelection): Item[] {
  if (!sel) return [];
  if (sel.kind === 'many') return [...(sel.items ?? [])];
  return KINDS.includes(sel.kind) && typeof sel.id === 'string' ? [{ kind: sel.kind as ItemKind, id: sel.id }] : [];
}

/** The selection for a list of items: nothing, one item, or many (duplicates dropped). */
export function pickedOf(items: ReadonlyArray<Item>): Picked {
  const out: Item[] = [];
  for (const it of items) if (!hasItem(out, it)) out.push({ kind: it.kind, id: it.id });
  if (out.length === 0) return null;
  return out.length === 1 ? out[0] : { kind: 'many', items: out };
}

/** Cmd/Ctrl-click: adds the item, or takes it away when it is already picked. */
export function toggleItem(sel: AnySelection, item: Item): Picked {
  const items = itemsOf(sel);
  return pickedOf(hasItem(items, item) ? items.filter((x) => !sameItem(x, item)) : [...items, item]);
}

/** Where an item sits in the result, EDITED seconds. */
export interface Timed extends Item { from: number; to: number }

/** Every item on the timeline with where it is; things that are cut away are left out. */
export function timedItems(doc: EditDoc, markers: ReadonlyArray<{ id: string; edited: number }> = []): Timed[] {
  const out: Timed[] = spans(doc).map((s) => ({ kind: 'clip' as const, id: s.clip.id, from: s.from, to: s.to }));
  for (const o of doc.overlays) {
    const p = overlayPieces(doc, o);
    if (p.length) out.push({ kind: 'overlay', id: o.id, from: p[0].from, to: p[p.length - 1].to });
  }
  for (const s of doc.sounds) if (!isParked(doc, s)) out.push({ kind: 'sound', id: s.id, from: s.at, to: soundEnd(s) });
  for (const m of markers) out.push({ kind: 'marker', id: m.id, from: m.edited, to: m.edited });
  return out;
}

/**
 * Shift-click: from the item picked first (`anchor`) to the one clicked, every item of the clicked
 * kind that lies wholly in that stretch of time (Final Cut and Premiere select a run of clips this way).
 * With no anchor of the same kind, just the clicked item is added.
 */
export function rangePick(all: ReadonlyArray<Timed>, anchor: Item | null, target: Item, sel: AnySelection): Picked {
  const a = anchor ? all.find((x) => sameItem(x, anchor)) : undefined;
  const t = all.find((x) => sameItem(x, target));
  if (!t) return pickedOf(itemsOf(sel));
  if (!a || a.kind !== t.kind) return pickedOf([...itemsOf(sel), target]);
  const lo = Math.min(a.from, t.from);
  const hi = Math.max(a.to, t.to);
  const run = all.filter((x) => x.kind === t.kind && x.from >= lo - 0.0005 && x.to <= hi + 0.0005);
  return pickedOf([...itemsOf(sel), ...run]);
}

/** A box on screen (CSS pixels). */
export interface Box { x: number; y: number; w: number; h: number }

/** The rectangle between where a marquee started and where the pointer is now. */
export function marqueeBox(x0: number, y0: number, x1: number, y1: number): Box {
  return { x: Math.min(x0, x1), y: Math.min(y0, y1), w: Math.abs(x1 - x0), h: Math.abs(y1 - y0) };
}

/** Every item whose drawn box the marquee overlaps (an item drawn in pieces counts once). */
export function marqueeHits(boxes: ReadonlyArray<Item & Box>, m: Box): Item[] {
  const out: Item[] = [];
  for (const b of boxes) {
    const overlaps = b.x < m.x + m.w && b.x + b.w > m.x && b.y < m.y + m.h && b.y + b.h > m.y;
    if (overlaps && !hasItem(out, b)) out.push({ kind: b.kind, id: b.id });
  }
  return out;
}

/** Items that no longer exist in the document (after an undo, a delete) are dropped from a selection. */
export function stillThere(doc: EditDoc, items: ReadonlyArray<Item>, markerIds: ReadonlySet<string>): Item[] {
  return items.filter((it) => {
    if (it.kind === 'clip') return doc.clips.some((c) => c.id === it.id);
    if (it.kind === 'overlay') return doc.overlays.some((o) => o.id === it.id);
    if (it.kind === 'sound') return doc.sounds.some((s) => s.id === it.id);
    return markerIds.has(it.id);
  });
}
