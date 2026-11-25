/**
 * What several picked items do together. Each function returns one new
 * document, so the editor commits it as one undo step ("Deleted 4 items").
 *
 * Rules, kept predictable (the complaint about every magnetic timeline is
 * that things move that you did not touch):
 * - Delete: clips are removed and what follows closes up (ripple, as a single
 *   clip delete does); overlays, markers and layout-free items simply go.
 *   Nothing is deleted when the clips picked are every clip of the edit.
 * - Lift: picked clips leave a gap of their length (lib/edit/clipCopy.ts);
 *   everything else picked is deleted as above.
 * - Move: overlays, sounds and markers move by the same amount, keeping their
 *   spacing; the whole group stops at the start or end of the edit. Clips are
 *   not moved by a group drag (they move one at a time in the clip order).
 * - Copy, paste, duplicate: overlays, sounds and markers keep their spacing;
 *   paste puts the first one at the playhead, duplicate right after the group.
 *   With clips picked, only the clips are copied (as repeats, lib/edit/clipCopy.ts):
 *   layers and markers on them sit on the take's time and come along by themselves.
 * Checked by lib/edit/__checks__/timeline-workflow.check.mjs.
 */

import { isGap, removeClip, round3, totalLength, type EditClip, type EditDoc, type EditMarker, type EditOverlay, type EditSound } from './doc';
import { copyClips, duplicateClips, liftClips, pasteClips, type ClipResult } from './clipCopy';
import { addMarker, markersOf, MAX_MARKERS, moveMarker, placedMarkers, removeMarker, type StudioMark } from './markers';
import { copyOverlay, moveOverlay, removeOverlay } from './overlays';
import { copySound, MAX_SOUNDS, moveSound, removeSound } from './sounds';
import { timedItems, type Item, type Timed } from './selection';

/** What the group functions need besides the document. */
export interface GroupCtx { duration: number; studio: ReadonlyArray<StudioMark> }
export type GroupResult = { ok: true; doc: EditDoc; label: string; items: Item[] } | { ok: false; message: string };

export const MAX_OVERLAYS = 200;
const EPS = 0.0005;

const count = (n: number, one: string) => `${n} ${n === 1 ? one : `${one}s`}`;

/** A short name for what a group holds ("3 clips", "2 items"). */
export function groupName(items: ReadonlyArray<Item>): string {
  const kinds = new Set(items.map((i) => i.kind));
  if (kinds.size === 1) {
    const k = items[0]?.kind;
    return count(items.length, k === 'overlay' ? 'layer' : k ?? 'item');
  }
  return count(items.length, 'item');
}

function timed(doc: EditDoc, ctx: GroupCtx, items: ReadonlyArray<Item>): Timed[] {
  const all = timedItems(doc, placedMarkers(doc, ctx.studio));
  return items.flatMap((it) => all.filter((x) => x.kind === it.kind && x.id === it.id));
}

/** Deletes every picked item; clips ripple. */
export function deleteItems(doc: EditDoc, ctx: GroupCtx, items: ReadonlyArray<Item>): GroupResult {
  const clips = new Set(items.filter((i) => i.kind === 'clip').map((i) => i.id));
  if (clips.size && doc.clips.every((c) => clips.has(c.id) || isGap(c))) return { ok: false, message: 'Keep at least one part of the take. Leave one clip out of the selection.' };
  let next = doc;
  let done = 0;
  for (const it of items) {
    const after = it.kind === 'clip' ? removeClip(next, it.id)
      : it.kind === 'overlay' ? removeOverlay(next, it.id)
        : it.kind === 'sound' ? removeSound(next, it.id)
          : removeMarker(next, ctx.studio, it.id);
    if (after) { next = after; done++; }
  }
  if (!done) return { ok: false, message: 'Nothing to delete.' };
  return { ok: true, doc: next, label: `Deleted ${groupName(items)}`, items: [] };
}

/** Lift: picked clips leave a gap of their length, nothing after them moves; anything else picked is deleted. */
export function liftItems(doc: EditDoc, ctx: GroupCtx, items: ReadonlyArray<Item>): GroupResult {
  const ids = clipIds(items);
  if (!ids.length) return deleteItems(doc, ctx, items);
  const lifted = liftClips(doc, ids);
  if (!lifted.ok) return lifted;
  const rest = items.filter((i) => i.kind !== 'clip');
  const after = rest.length ? deleteItems(lifted.doc, ctx, rest) : null;
  const next = after?.ok ? after.doc : lifted.doc;
  return { ok: true, doc: next, label: `Lifted ${groupName(items)}`, items: lifted.ids.map((id) => ({ kind: 'clip' as const, id })) };
}

/** How far the group may move (EDITED seconds) before one of its items would leave the edit. */
export function moveLimits(doc: EditDoc, ctx: GroupCtx, items: ReadonlyArray<Item>): { min: number; max: number } {
  const total = totalLength(doc);
  let min = -Infinity;
  let max = Infinity;
  for (const t of timed(doc, ctx, items)) {
    if (t.kind === 'clip') continue;
    const length = t.kind === 'marker' ? 0 : t.to - t.from;
    const end = t.kind === 'sound' ? Math.max(0, total - 0.05) : total - length;
    min = Math.max(min, -t.from);
    max = Math.min(max, end - t.from);
  }
  return { min: Number.isFinite(min) ? min : 0, max: Number.isFinite(max) ? Math.max(0, max) : 0 };
}

/** Moves the picked overlays, sounds and markers by `delta` EDITED seconds, keeping their spacing. */
export function moveItems(doc: EditDoc, ctx: GroupCtx, items: ReadonlyArray<Item>, delta: number): GroupResult {
  const lim = moveLimits(doc, ctx, items);
  const d = round3(Math.min(lim.max, Math.max(lim.min, delta)));
  const movable = timed(doc, ctx, items).filter((t) => t.kind !== 'clip');
  if (!movable.length) return { ok: false, message: 'Clips move one at a time: drag a clip by its top bar.' };
  if (Math.abs(d) < EPS) return { ok: false, message: 'The group is already at the edge of the edit.' };
  // Every item is placed from the ORIGINAL document's times, so the spacing cannot drift.
  let next = doc;
  for (const t of movable) {
    const after = t.kind === 'overlay' ? moveOverlay(next, t.id, t.from + d, ctx.duration)
      : t.kind === 'sound' ? moveSound(next, t.id, t.from + d)
        : moveMarker(next, ctx.studio, t.id, t.from + d);
    if (after) next = after;
  }
  return { ok: true, doc: next, label: `Moved ${groupName(movable)}`, items: [...items] };
}

/** What was copied: each item with how far after the first one it starts (EDITED seconds). */
export type Copied =
  | { kind: 'overlay'; offset: number; overlay: EditOverlay }
  | { kind: 'sound'; offset: number; sound: EditSound }
  | { kind: 'marker'; offset: number; marker: EditMarker }
  | { kind: 'clip'; offset: number; clip: EditClip };

const clipIds = (items: ReadonlyArray<Item>) => items.filter((i) => i.kind === 'clip').map((i) => i.id);

const fromClips = (r: ClipResult, label: string): GroupResult => (r.ok
  ? { ok: true, doc: r.doc, label: `${label} ${groupName(r.ids.map((id) => ({ kind: 'clip' as const, id })))}`, items: r.ids.map((id) => ({ kind: 'clip' as const, id })) }
  : r);

/** The picked items for the clipboard: the clips alone when any are picked, else the overlays, sounds and markers. */
export function copyItems(doc: EditDoc, ctx: GroupCtx, items: ReadonlyArray<Item>): Copied[] {
  const ids = clipIds(items);
  if (ids.length) return copyClips(doc, ids).map((clip) => ({ kind: 'clip', offset: 0, clip }));
  const list = timed(doc, ctx, items).filter((t) => t.kind !== 'clip');
  const first = Math.min(...list.map((t) => t.from));
  const markers = markersOf(doc, ctx.studio);
  return list.flatMap((t): Copied[] => {
    const offset = round3(t.from - first);
    if (t.kind === 'overlay') { const o = doc.overlays.find((x) => x.id === t.id); return o ? [{ kind: 'overlay', offset, overlay: o }] : []; }
    if (t.kind === 'sound') { const s = doc.sounds.find((x) => x.id === t.id); return s ? [{ kind: 'sound', offset, sound: s }] : []; }
    const m = markers.find((x) => x.id === t.id);
    return m ? [{ kind: 'marker', offset, marker: m }] : [];
  });
}

/** Puts copied items into the edit with the first at `at` (EDITED seconds), spacing kept. */
export function pasteItems(doc: EditDoc, ctx: GroupCtx, copied: ReadonlyArray<Copied>, at: number, verb = 'Pasted'): GroupResult {
  if (!copied.length) return { ok: false, message: 'Nothing is copied.' };
  const clips = copied.flatMap((c) => (c.kind === 'clip' ? [c.clip] : []));
  if (clips.length) return fromClips(pasteClips(doc, clips, at), verb);
  const add = (k: Copied['kind']) => copied.filter((c) => c.kind === k).length;
  if (doc.overlays.length + add('overlay') > MAX_OVERLAYS) return { ok: false, message: `An edit can hold up to ${MAX_OVERLAYS} added layers.` };
  if (doc.sounds.length + add('sound') > MAX_SOUNDS) return { ok: false, message: `An edit can hold up to ${MAX_SOUNDS} sounds. Delete one first.` };
  if (markersOf(doc, ctx.studio).length + add('marker') > MAX_MARKERS) return { ok: false, message: `An edit can hold up to ${MAX_MARKERS} markers.` };
  let next = doc;
  const made: Item[] = [];
  for (const c of copied) {
    const t = at + c.offset;
    if (c.kind === 'overlay') { const r = copyOverlay(next, c.overlay, ctx.duration, t); next = r.doc; made.push({ kind: 'overlay', id: r.id }); }
    else if (c.kind === 'sound') { const r = copySound(next, c.sound, t); if (r) { next = r.doc; made.push({ kind: 'sound', id: r.id }); } }
    else if (c.kind === 'marker') { const r = addMarker(next, ctx.studio, t, c.marker.label, c.marker.color); if (r) { next = r.doc; made.push({ kind: 'marker', id: r.id }); } }
  }
  return made.length ? { ok: true, doc: next, label: `${verb} ${groupName(made)}`, items: made } : { ok: false, message: 'Nothing could be pasted.' };
}

/** Copies of the picked items right after the group (CapCut's and Clipchamp's Duplicate). */
export function duplicateItems(doc: EditDoc, ctx: GroupCtx, items: ReadonlyArray<Item>): GroupResult {
  const ids = clipIds(items);
  if (ids.length) return fromClips(duplicateClips(doc, ids), 'Duplicated');
  const copied = copyItems(doc, ctx, items);
  if (!copied.length) return { ok: false, message: 'Select something to duplicate.' };
  const list = timed(doc, ctx, items).filter((t) => t.kind !== 'clip');
  const from = Math.min(...list.map((t) => t.from));
  const to = Math.max(...list.map((t) => t.to));
  const at = Math.max(from + 0.1, to);
  return pasteItems(doc, ctx, copied, Math.min(at, Math.max(0, totalLength(doc) - 0.05)), 'Duplicated');
}
