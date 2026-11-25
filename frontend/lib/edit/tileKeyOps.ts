/**
 * Keyframes on people's tiles (doc.people[id].tileKeys): the document changes. The maths is in tileKeys.ts; checked
 * by lib/edit/__checks__/tile-keys.check.mjs.
 *
 * The model is the added sources' (overlayKeys.ts, CapCut's): "Add keyframe" records the tile as it is at the
 * playhead; after that, changing its place, size, rotation or opacity changes the keyframe at the playhead, or adds
 * one there, so what you see is what you set. Times are SOURCE seconds (tileKeys.ts).
 */

import type { EditDoc, EditPerson } from './doc';
import { KEY_SNAP_SEC, MAX_KEYS, type Ease, type OverlayKey } from './keyframes';
import { cleanTileKey, tileValuesAt, type TileKind } from './tileKeys';

export type TileField = 'x' | 'y' | 's' | 'r' | 'o';

export const tileKeysOf = (doc: EditDoc, personId: string, kind: TileKind): OverlayKey[] => doc.people[personId]?.tileKeys?.[kind] ?? [];

const at = (keys: OverlayKey[], t: number) => keys.findIndex((k) => Math.abs(k.t - t) < KEY_SNAP_SEC);
const sorted = (keys: OverlayKey[]) => [...keys].sort((a, b) => a.t - b.t);

function withTileKeys(doc: EditDoc, personId: string, kind: TileKind, fn: (keys: OverlayKey[]) => OverlayKey[] | null): EditDoc | null {
  const keys = fn(tileKeysOf(doc, personId, kind));
  if (!keys) return null;
  const person: EditPerson = { ...doc.people[personId] };
  const all = { ...person.tileKeys };
  if (keys.length) all[kind] = keys.slice(0, MAX_KEYS).map(cleanTileKey); else delete all[kind];
  if (Object.keys(all).length) person.tileKeys = all; else delete person.tileKeys;
  if (JSON.stringify(person) === JSON.stringify(doc.people[personId] ?? {})) return null;
  const people = { ...doc.people };
  if (Object.keys(person).length) people[personId] = person; else delete people[personId];
  return { ...doc, people };
}

/** A keyframe at `t` recording the tile as drawn now (nothing moves on screen). Null when there is one there already. */
export function addTileKey(doc: EditDoc, personId: string, kind: TileKind, t: number): EditDoc | null {
  return withTileKeys(doc, personId, kind, (keys) => {
    if (keys.length >= MAX_KEYS || at(keys, t) >= 0) return null;
    const near = [...keys].reverse().find((k) => k.t <= t);
    return sorted([...keys, { t, ...tileValuesAt(keys, t), ...(near?.ease ? { ease: near.ease } : {}) }]);
  });
}

/** Changes the tile at `t`: the keyframe there, or a new one there holding the values drawn now with the change. */
export function setTileAt(doc: EditDoc, personId: string, kind: TileKind, t: number, patch: Partial<Record<TileField, number>>): EditDoc | null {
  return withTileKeys(doc, personId, kind, (keys) => {
    const i = at(keys, t);
    if (i >= 0) return keys.map((k, j) => (j === i ? { ...k, ...patch } : k));
    if (keys.length >= MAX_KEYS) return null;
    const near = [...keys].reverse().find((k) => k.t <= t);
    return sorted([...keys, { t, ...tileValuesAt(keys, t), ...patch, ...(near?.ease ? { ease: near.ease } : {}) }]);
  });
}

export const removeTileKey = (doc: EditDoc, personId: string, kind: TileKind, t: number): EditDoc | null =>
  withTileKeys(doc, personId, kind, (keys) => { const i = at(keys, t); return i < 0 ? null : keys.filter((_, j) => j !== i); });

export const clearTileKeys = (doc: EditDoc, personId: string, kind: TileKind): EditDoc | null =>
  withTileKeys(doc, personId, kind, (keys) => (keys.length ? [] : null));

/** The easing of the stretch that leaves the keyframe at `t`. */
export function setTileKeyEase(doc: EditDoc, personId: string, kind: TileKind, t: number, ease: Ease): EditDoc | null {
  return withTileKeys(doc, personId, kind, (keys) => {
    const i = at(keys, t);
    if (i < 0) return null;
    const { ease: _old, ...rest } = keys[i];
    return keys.map((k, j) => (j === i ? (ease === 'linear' ? rest : { ...rest, ease }) : k));
  });
}
