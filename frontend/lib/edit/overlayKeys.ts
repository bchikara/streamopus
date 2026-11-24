/**
 * Keyframes on added sources (doc.overlays[].keys): the document changes. The maths is in keyframes.ts;
 * checked by lib/edit/__checks__/keyframes.check.mjs.
 *
 * Behaviour (CapCut's keyframes, the model most consumer editors share):
 * - "Add keyframe" records where the source is at the playhead: position, size, rotation and opacity.
 * - With keyframes, moving, resizing, rotating or fading the source changes the keyframe at the playhead,
 *   or adds one there when there is none, so what you see is always what you set. Crop, filters and
 *   everything else stay one setting for the whole source.
 * - The first keyframe also starts from the Layout box, so adding one changes nothing on screen.
 * - Times are the source's own clock (seconds of it shown, overlays.ts overlayClock), like its animations.
 */

import type { Layer } from '@/lib/stage/scene';
import type { EditDoc, EditOverlay } from './doc';
import { keyedBox, keyFrom, KEY_SNAP_SEC, MAX_KEYS, type Ease, type KeyBox, type OverlayKey } from './keyframes';
import { overlayPieces } from './overlays';

const KEYED = ['x', 'y', 'w', 'h', 'rotation', 'opacity'] as const;
const boxOf = (l: Layer): KeyBox => ({ x: l.x, y: l.y, w: l.w, h: l.h, rotation: l.rotation, opacity: l.opacity });

/** The layer as drawn at `clock` seconds shown (its keyframes applied); the layer itself when it has none. */
export function keyedLayer(o: Pick<EditOverlay, 'layer' | 'keys'>, clock: number): Layer {
  if (!o.keys?.length) return o.layer;
  return { ...o.layer, ...keyedBox(boxOf(o.layer), o.keys, clock) };
}

const at = (keys: OverlayKey[], t: number) => keys.findIndex((k) => Math.abs(k.t - t) < KEY_SNAP_SEC);
const sorted = (keys: OverlayKey[]) => [...keys].sort((a, b) => a.t - b.t);

function withKeys(doc: EditDoc, id: string, fn: (o: EditOverlay) => OverlayKey[] | null): EditDoc | null {
  const i = doc.overlays.findIndex((o) => o.id === id);
  if (i < 0) return null;
  const o = doc.overlays[i];
  const keys = fn(o);
  if (!keys) return null;
  const next: EditOverlay = { ...o };
  if (keys.length) next.keys = keys.slice(0, MAX_KEYS); else delete next.keys;
  if (JSON.stringify(next) === JSON.stringify(o)) return null;
  return { ...doc, overlays: doc.overlays.map((x, k) => (k === i ? next : x)) };
}

/** A keyframe at `clock` recording where the source is drawn now. Null when there already is one there. */
export function addKey(doc: EditDoc, id: string, clock: number): EditDoc | null {
  return withKeys(doc, id, (o) => {
    const keys = o.keys ?? [];
    if (keys.length >= MAX_KEYS || at(keys, clock) >= 0) return null;
    const near = [...keys].reverse().find((k) => k.t <= clock) ?? keys[0];
    return sorted([...keys, keyFrom(o.layer, keyedBox(boxOf(o.layer), keys, clock), clock, near?.ease)]);
  });
}

/**
 * A change to the source made at `clock`: with keyframes, its place, size, rotation and opacity go to the
 * keyframe there (made when missing) and the rest to the source; without, all of it to the source.
 */
export function patchAt(doc: EditDoc, id: string, patch: Partial<Layer>, clock: number | null): EditDoc | null {
  const o = doc.overlays.find((x) => x.id === id);
  if (!o) return null;
  const keyed = KEYED.some((k) => k in patch);
  if (!o.keys?.length || !keyed || clock === null) return patchLayer(doc, id, patch);
  const rest: Partial<Layer> = { ...patch };
  for (const k of KEYED) delete rest[k];
  const base = Object.keys(rest).length ? patchLayer(doc, id, rest) ?? doc : doc;
  const current = base.overlays.find((x) => x.id === id) as EditOverlay;
  const now = { ...keyedBox(boxOf(current.layer), current.keys, clock), ...pick(patch) };
  // A resize that changes the shape changes the Layout box (scale is the same both ways).
  const shaped = patch.w !== undefined && patch.h !== undefined && Math.abs(patch.w / patch.h - current.layer.w / current.layer.h) > 1e-3;
  const layer = shaped ? { ...current.layer, h: current.layer.w * (patch.h as number) / (patch.w as number) } : current.layer;
  const withBox = shaped ? { ...base, overlays: base.overlays.map((x) => (x.id === id ? { ...x, layer } : x)) } : base;
  return withKeys(withBox, id, (x) => {
    const keys = x.keys ?? [];
    const i = at(keys, clock);
    const key = keyFrom(layer, now, i >= 0 ? keys[i].t : clock, i >= 0 ? keys[i].ease : undefined);
    return sorted(i >= 0 ? keys.map((k, j) => (j === i ? key : k)) : [...keys, key]);
  }) ?? (withBox === doc ? null : withBox);
}

function pick(p: Partial<Layer>): Partial<KeyBox> {
  const out: Partial<KeyBox> = {};
  for (const k of KEYED) if (typeof p[k] === 'number') out[k] = p[k] as number;
  return out;
}

function patchLayer(doc: EditDoc, id: string, patch: Partial<Layer>): EditDoc | null {
  const i = doc.overlays.findIndex((o) => o.id === id);
  if (i < 0) return null;
  const o = doc.overlays[i];
  const layer = { ...o.layer, ...patch, id: o.layer.id, props: { ...o.layer.props, ...(patch.props ?? {}) } };
  if (JSON.stringify(layer) === JSON.stringify(o.layer)) return null;
  return { ...doc, overlays: doc.overlays.map((x, k) => (k === i ? { ...o, layer } : x)) };
}

export const removeKey = (doc: EditDoc, id: string, t: number) => withKeys(doc, id, (o) => { const keys = o.keys ?? []; const i = at(keys, t); return i < 0 ? null : keys.filter((_, j) => j !== i); });
export const clearKeys = (doc: EditDoc, id: string) => withKeys(doc, id, (o) => (o.keys?.length ? [] : null));

/** Moves a keyframe in time (held inside the time the source is seen); one already at the target is replaced. */
export function moveKey(doc: EditDoc, id: string, from: number, to: number, seen: number): EditDoc | null {
  return withKeys(doc, id, (o) => {
    const keys = o.keys ?? [];
    const i = at(keys, from);
    if (i < 0) return null;
    const t = Math.round(Math.min(Math.max(0, seen), Math.max(0, to)) * 1000) / 1000;
    const rest = keys.filter((k, j) => j !== i && Math.abs(k.t - t) >= KEY_SNAP_SEC);
    return sorted([...rest, { ...keys[i], t }]);
  });
}

/** The easing of the stretch that leaves the keyframe at `t`. */
export function setKeyEase(doc: EditDoc, id: string, t: number, ease: Ease): EditDoc | null {
  return withKeys(doc, id, (o) => {
    const keys = o.keys ?? [];
    const i = at(keys, t);
    if (i < 0) return null;
    const { ease: _old, ...rest } = keys[i];
    return keys.map((k, j) => (j === i ? (ease === 'linear' ? rest : { ...rest, ease }) : k));
  });
}

/** Where a keyframe sits in EDITED time (the inverse of overlayClock), or null when that part of the source is cut. */
export function keyEdited(doc: EditDoc, o: EditOverlay, t: number): number | null {
  let before = 0;
  for (const p of overlayPieces(doc, o)) {
    const len = p.to - p.from;
    if (t <= before + len + 1e-6) return p.from + Math.max(0, t - before);
    before += len;
  }
  return null;
}
