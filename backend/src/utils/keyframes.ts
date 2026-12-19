/**
 * Ken Burns on image clips and keyframes on added sources: the maths, and how they are stored.
 * The maths is an identical twin of frontend/lib/edit/keyframes.ts (the editor preview and the export's
 * layer page draw from that one; the export planner frames image clips with ffmpeg and finds the overlay
 * frames that move from this one). utils/__checks__/keyframes.check.ts holds both to the same numbers.
 * The research and the model are written down at the top of the frontend file. The storing rules
 * (sanitizeImageLook, sanitizeKeys) are at the end and are the server's only.
 */

export type Ease = 'linear' | 'in' | 'out' | 'inOut';
export const EASES: readonly Ease[] = ['linear', 'in', 'out', 'inOut'];
export const EASE_LABEL: Record<Ease, string> = { linear: 'Linear', in: 'Ease in', out: 'Ease out', inOut: 'Ease in and out' };

const clamp01 = (p: number) => (p > 0 ? (p < 1 ? p : 1) : 0);
const lerp = (a: number, b: number, p: number) => a + (b - a) * p;

/** Progress `p` (0..1) through an easing. Quadratic, so the export can write the same curve as an ffmpeg expression. */
export function eased(kind: Ease | undefined, p: number): number {
  const q = clamp01(p);
  if (kind === 'in') return q * q;
  if (kind === 'out') return 1 - (1 - q) * (1 - q);
  if (kind === 'inOut') return q < 0.5 ? 2 * q * q : 1 - 2 * (1 - q) * (1 - q);
  return q;
}

// ---- Images and Ken Burns

/** Seconds an image clip lasts when added (Clipchamp, Premiere). Held to the freeze frame limits (clipTime.ts). */
export const IMAGE_DEFAULT_SEC = 5;
export const MIN_IMAGE_ZOOM = 1;
export const MAX_IMAGE_ZOOM = 5;

/** One framing of a picture: the view's centre (0..1 of the picture's width and height) and its zoom (1 = the whole Fit or Fill view). */
export interface ImageFrame { x: number; y: number; z: number }
/**
 * How an image clip shows its picture; absent on a clip means Fit, no motion. `fill`: crop to fill the
 * canvas instead of showing it whole. `from` alone: a fixed framing; `from` and `to`: Ken Burns from one to
 * the other over the clip, through `ease`. `part`: a piece of a split image clip shows this stretch of the
 * whole motion (so a split does not restart it).
 */
export interface ImageLook { fill?: boolean; from?: ImageFrame; to?: ImageFrame; ease?: Ease; part?: [number, number] }
export interface Size { w: number; h: number }
/** What of the picture is seen, in picture units (0..1 of its width and height); may reach past the picture (Fit). */
export interface View { x: number; y: number; w: number; h: number }

export const CENTRE: ImageFrame = { x: 0.5, y: 0.5, z: 1 };
/** Ken Burns when it is first turned on: a slow push in to 115% on the middle (iMovie's start is a gentle zoom in). */
export const KB_START: ImageFrame = { x: 0.5, y: 0.5, z: 1 };
export const KB_END: ImageFrame = { x: 0.5, y: 0.5, z: 1.15 };

/** The Fit or Fill view of a picture on a canvas, in picture units, before any zoom. */
export function baseView(img: Size, canvas: Size, fill: boolean): { w: number; h: number } {
  const a = img.w / img.h;
  const A = canvas.w / canvas.h;
  const wider = a > A;
  if (fill) return wider ? { w: A / a, h: 1 } : { w: 1, h: a / A };
  return wider ? { w: 1, h: a / A } : { w: A / a, h: 1 };
}

/** One axis: a view no larger than the picture stays inside it; a larger one (Fit) is centred. */
function placeAxis(centre: number, size: number): number {
  if (size >= 1) return (1 - size) / 2;
  return Math.min(1 - size, Math.max(0, centre - size / 2));
}

/** The view a framing shows. */
export function viewOf(img: Size, canvas: Size, fill: boolean, f: ImageFrame = CENTRE): View {
  const base = baseView(img, canvas, fill);
  const z = Math.min(MAX_IMAGE_ZOOM, Math.max(MIN_IMAGE_ZOOM, f.z));
  const w = base.w / z;
  const h = base.h / z;
  return { x: placeAxis(f.x, w), y: placeAxis(f.y, h), w, h };
}

/** True when the look moves (Ken Burns with two different framings). */
export function moves(look: ImageLook | undefined): boolean {
  const a = look?.from;
  const b = look?.to;
  return Boolean(a && b && (Math.abs(a.x - b.x) > 1e-6 || Math.abs(a.y - b.y) > 1e-6 || Math.abs(a.z - b.z) > 1e-6));
}

/** How far through the motion the clip is, `offset` EDITED seconds into a clip `length` long (eased, its `part` counted in). */
export function imageProgress(look: ImageLook | undefined, offset: number, length: number): number {
  const q = length > 0 ? clamp01(offset / length) : 0;
  const part = look?.part ?? [0, 1];
  return eased(look?.ease, lerp(part[0], part[1], q));
}

/** The view an image clip shows `offset` EDITED seconds in. The box edges move in a straight line between the two framings. */
export function imageView(img: Size, canvas: Size, look: ImageLook | undefined, offset: number, length: number): View {
  const fill = look?.fill === true;
  const a = viewOf(img, canvas, fill, look?.from ?? CENTRE);
  if (!moves(look)) return a;
  const b = viewOf(img, canvas, fill, look?.to ?? CENTRE);
  const p = imageProgress(look, offset, length);
  return { x: lerp(a.x, b.x, p), y: lerp(a.y, b.y, p), w: lerp(a.w, b.w, p), h: lerp(a.h, b.h, p) };
}

/** Where the whole picture is drawn for a view, as fractions of the canvas (left, top, width, height). */
export function placement(v: View): { x: number; y: number; w: number; h: number } {
  return { x: -v.x / v.w, y: -v.y / v.h, w: 1 / v.w, h: 1 / v.h };
}

// ---- Keyframes on added sources

export const MAX_KEYS = 60;
export const MIN_KEY_SCALE = 0.05;
export const MAX_KEY_SCALE = 10;
/** Two keyframes closer than this (seconds) are one: a press on a keyframe changes it. */
export const KEY_SNAP_SEC = 1 / 60;

/**
 * A keyframe: `t` seconds of the source shown (its own clock, overlays.ts overlayClock), the centre of its
 * box (`x`, `y`, % of the canvas), its scale `s` (1 = the size set in Layout), rotation `r` (degrees) and
 * opacity `o` (0..1). `ease` shapes the stretch from this keyframe to the next.
 */
export interface OverlayKey { t: number; x: number; y: number; s: number; r: number; o: number; ease?: Ease }
export interface KeyBox { x: number; y: number; w: number; h: number; rotation: number; opacity: number }
type KeyValues = Pick<OverlayKey, 'x' | 'y' | 's' | 'r' | 'o'>;

/** The values at a clock: held before the first and after the last keyframe; null when there are none. */
export function keyValuesAt(keys: ReadonlyArray<OverlayKey> | undefined, clock: number): KeyValues | null {
  if (!keys || keys.length === 0) return null;
  const pick = (k: OverlayKey): KeyValues => ({ x: k.x, y: k.y, s: k.s, r: k.r, o: k.o });
  if (clock <= keys[0].t) return pick(keys[0]);
  const last = keys[keys.length - 1];
  if (clock >= last.t) return pick(last);
  let i = 0;
  while (i < keys.length - 2 && clock >= keys[i + 1].t) i++;
  const a = keys[i];
  const b = keys[i + 1];
  const p = eased(a.ease, b.t > a.t ? (clock - a.t) / (b.t - a.t) : 1);
  return { x: lerp(a.x, b.x, p), y: lerp(a.y, b.y, p), s: lerp(a.s, b.s, p), r: lerp(a.r, b.r, p), o: lerp(a.o, b.o, p) };
}

/** A layer's box at a clock with its keyframes applied (scaled about its centre); the box itself when there are none. */
export function keyedBox(box: KeyBox, keys: ReadonlyArray<OverlayKey> | undefined, clock: number): KeyBox {
  const v = keyValuesAt(keys, clock);
  if (!v) return box;
  const w = box.w * v.s;
  const h = box.h * v.s;
  return { x: v.x - w / 2, y: v.y - h / 2, w, h, rotation: v.r, opacity: Math.min(1, Math.max(0, v.o)) };
}

/** True when the keyframes change the picture at this clock (between two keyframes that differ). */
export function keysMoving(keys: ReadonlyArray<OverlayKey> | undefined, clock: number): boolean {
  if (!keys || keys.length < 2) return false;
  for (let i = 0; i < keys.length - 1; i++) {
    const a = keys[i];
    const b = keys[i + 1];
    if (clock > a.t && clock < b.t) return a.x !== b.x || a.y !== b.y || a.s !== b.s || a.r !== b.r || a.o !== b.o;
  }
  return false;
}

const r3 = (n: number) => Math.round(n * 1000) / 1000;

/** The keyframe that puts a layer whose Layout box is `base` at `now`, at clock `t`. */
export function keyFrom(base: Pick<KeyBox, 'w'>, now: KeyBox, t: number, ease?: Ease): OverlayKey {
  const s = base.w > 0 ? now.w / base.w : 1;
  return {
    t: r3(Math.max(0, t)), x: r3(now.x + now.w / 2), y: r3(now.y + now.h / 2),
    s: r3(Math.min(MAX_KEY_SCALE, Math.max(MIN_KEY_SCALE, s))), r: r3(now.rotation), o: r3(Math.min(1, Math.max(0, now.opacity))),
    ...(ease && ease !== 'linear' ? { ease } : {}),
  };
}

// ---- Storing (server only)

type Raw = Record<string, unknown>;
const isObject = (v: unknown): v is Raw => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const clampTo = (v: number, lo: number, hi: number) => r3(Math.min(hi, Math.max(lo, v)));
const easeOf = (v: unknown): Ease | undefined => (EASES.includes(v as Ease) && v !== 'linear' ? (v as Ease) : undefined);

function frameOf(raw: unknown): ImageFrame | undefined {
  if (!isObject(raw) || !finite(raw.x) || !finite(raw.y) || !finite(raw.z)) return undefined;
  return { x: clampTo(raw.x, 0, 1), y: clampTo(raw.y, 0, 1), z: clampTo(raw.z, MIN_IMAGE_ZOOM, MAX_IMAGE_ZOOM) };
}

/** An image clip's look with defaults left out; undefined when it is the plain Fit with no framing (so it is not stored). */
export function sanitizeImageLook(raw: unknown): ImageLook | undefined {
  if (!isObject(raw)) return undefined;
  const out: ImageLook = {};
  if (raw.fill === true) out.fill = true;
  const from = frameOf(raw.from);
  const to = from ? frameOf(raw.to) : undefined;
  if (from) out.from = from;
  if (to) {
    out.to = to;
    const ease = easeOf(raw.ease);
    if (ease) out.ease = ease;
    const part = Array.isArray(raw.part) ? raw.part : null;
    if (part && finite(part[0]) && finite(part[1])) {
      const a = clampTo(part[0], 0, 1);
      const b = clampTo(part[1], 0, 1);
      if (b > a && (a > 0 || b < 1)) out.part = [a, b];
    }
  }
  return Object.keys(out).length ? out : undefined;
}

/** An overlay's keyframes, sorted, one per moment (the last sent wins), held to sane values; undefined when there are none. */
export function sanitizeKeys(raw: unknown, maxClock: number): OverlayKey[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const out: OverlayKey[] = [];
  for (const item of raw.slice(0, MAX_KEYS * 2)) {
    if (!isObject(item) || ![item.t, item.x, item.y, item.s, item.r, item.o].every(finite)) continue;
    const key: OverlayKey = {
      t: clampTo(item.t as number, 0, maxClock), x: clampTo(item.x as number, -500, 600), y: clampTo(item.y as number, -500, 600),
      s: clampTo(item.s as number, MIN_KEY_SCALE, MAX_KEY_SCALE), r: clampTo(item.r as number, -3600, 3600), o: clampTo(item.o as number, 0, 1),
    };
    const ease = easeOf(item.ease);
    if (ease) key.ease = ease;
    const same = out.findIndex((k) => Math.abs(k.t - key.t) < KEY_SNAP_SEC / 2);
    if (same >= 0) out[same] = key; else out.push(key);
  }
  out.sort((a, b) => a.t - b.t);
  return out.length ? out.slice(0, MAX_KEYS) : undefined;
}
