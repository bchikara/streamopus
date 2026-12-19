/**
 * Keyframes on a person's tile (their camera or shared screen): position, scale, rotation and opacity at chosen
 * moments, with the easing set of added sources (keyframes.ts: the same OverlayKey and the same `keyValuesAt`).
 *
 * A tile's keyframe holds offsets from where the layout puts the tile, so a keyed tile keeps following the layout:
 * `x`, `y` move its centre (% of the canvas width and height; 0 = where the layout puts it), `s` scales it about its
 * centre (1 = the layout's size), `r` turns it (degrees), `o` is its opacity. `t` is SOURCE seconds, like a punch-in,
 * so a keyframe stays on the moment it was set when clips are cut or moved.
 *
 * Precedence with punch-ins (picture.ts): a punch-in zooms the picture inside the tile, keyframes move the tile
 * itself. Both apply, the punch-in first: a tile keyed to 2x with a 1.5x punch-in is twice its size and shows its
 * picture pushed in 1.5x. The editor says this where both are set (frontend picture/TileMotionSection.tsx).
 *
 * The export's twin of frontend/lib/edit/tileKeys.ts: the same code (checked equal by
 * services/export/__checks__/export-tile-keys.check.ts); services/export/tileMotion.ts draws it with ffmpeg.
 */

import { eased, keyValuesAt, MAX_KEYS, MIN_KEY_SCALE, MAX_KEY_SCALE, type Ease, type OverlayKey } from './keyframes';

export type TileKind = 'camera' | 'screen';
export type TileKeys = Partial<Record<TileKind, OverlayKey[]>>;
/** A tile's box (% of the canvas) and how it is drawn. */
export interface TileBox { x: number; y: number; w: number; h: number; rotation: number; opacity: number }
export interface TileRect { x: number; y: number; w: number; h: number }

export const NEUTRAL_KEY = { x: 0, y: 0, s: 1, r: 0, o: 1 } as const;
export const TILE_KEY_LIMITS = { x: [-100, 100], y: [-100, 100], s: [MIN_KEY_SCALE, MAX_KEY_SCALE], r: [-720, 720], o: [0, 1] } as const;

const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));
const r3 = (n: number) => Math.round(n * 1000) / 1000;

/** The values at a source time; neutral when there are no keyframes. */
export function tileValuesAt(keys: ReadonlyArray<OverlayKey> | undefined, t: number): { x: number; y: number; s: number; r: number; o: number } {
  return keyValuesAt(keys, t) ?? { ...NEUTRAL_KEY };
}

/** The tile's box at a source time: the layout's rect moved, scaled about its centre, turned and faded. */
export function tileBoxAt(rect: TileRect, keys: ReadonlyArray<OverlayKey> | undefined, t: number): TileBox {
  const v = tileValuesAt(keys, t);
  const w = rect.w * v.s;
  const h = rect.h * v.s;
  return { x: rect.x + rect.w / 2 + v.x - w / 2, y: rect.y + rect.h / 2 + v.y - h / 2, w, h, rotation: v.r, opacity: clamp(v.o, 0, 1) };
}

/** True when keyframes change the tile at some moment (any keyframe away from neutral). */
export function tileKeysActive(keys: ReadonlyArray<OverlayKey> | undefined): boolean {
  return Boolean(keys?.some((k) => k.x !== 0 || k.y !== 0 || k.s !== 1 || k.r !== 0 || k.o !== 1));
}

/** One keyframe's value of one field between two keyframes, `p` 0..1 of the way (the ease of the first). */
export const fieldBetween = (a: OverlayKey, b: OverlayKey, field: 'x' | 'y' | 's' | 'r' | 'o', p: number): number => a[field] + (b[field] - a[field]) * eased(a.ease, p);

/** A keyframe cleaned to the tile's limits. */
export function cleanTileKey(k: OverlayKey): OverlayKey {
  const L = TILE_KEY_LIMITS;
  return {
    t: r3(Math.max(0, k.t)), x: r3(clamp(k.x, L.x[0], L.x[1])), y: r3(clamp(k.y, L.y[0], L.y[1])), s: r3(clamp(k.s, L.s[0], L.s[1])),
    r: r3(clamp(k.r, L.r[0], L.r[1])), o: r3(clamp(k.o, L.o[0], L.o[1])), ...(k.ease && k.ease !== 'linear' ? { ease: k.ease } : {}),
  };
}

/** Clean tile keyframes for both kinds: sorted, one per moment, held to `extent` seconds; undefined when there are none. */
export function cleanTileKeys(v: unknown, extent: number): TileKeys | undefined {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return undefined;
  const raw = v as Record<string, unknown>;
  const out: TileKeys = {};
  for (const kind of ['camera', 'screen'] as const) {
    const list = raw[kind];
    if (!Array.isArray(list)) continue;
    const keys: OverlayKey[] = [];
    for (const item of list.slice(0, MAX_KEYS * 2)) {
      if (!item || typeof item !== 'object') continue;
      const k = item as Record<string, unknown>;
      const fields = [k.t, k.x, k.y, k.s, k.r, k.o];
      if (!fields.every((n) => typeof n === 'number' && Number.isFinite(n))) continue;
      const ease = k.ease === 'in' || k.ease === 'out' || k.ease === 'inOut' ? (k.ease as Ease) : undefined;
      const key = cleanTileKey({ t: Math.min(extent, k.t as number), x: k.x as number, y: k.y as number, s: k.s as number, r: k.r as number, o: k.o as number, ...(ease ? { ease } : {}) });
      const same = keys.findIndex((q) => Math.abs(q.t - key.t) < 1 / 120);
      if (same >= 0) keys[same] = key; else keys.push(key);
    }
    keys.sort((a, b) => a.t - b.t);
    if (keys.length) out[kind] = keys.slice(0, MAX_KEYS);
  }
  return Object.keys(out).length ? out : undefined;
}
