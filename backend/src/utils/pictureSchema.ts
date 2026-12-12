import { randomUUID } from 'crypto';
import { cleanBackground } from './background';
import { cleanFollow, isSteady } from './keepInFrame';
import { cleanEffects, cleanGrade } from './grade';
import { cleanLook } from './looks';
import { cleanMask } from './shapeMask';
import { COLOR_KEYS, LIMITS, MAX_ZOOMS, type EditZoom, type Picture, type PersonPicture, type PictureCrop } from './picture';

/**
 * Cleaning of the picture settings an edit stores (utils/picture.ts): a person's camera and
 * screen (`EditPerson.camera`, `.screen`, and per added source in `.bySource`) and punch-ins
 * (`EditDoc.zooms`). Numbers are clamped and rounded to 3 places; a setting at its neutral value
 * is left out, and a picture with nothing set is dropped, so an edit nobody touched is stored
 * (and hashed) exactly as before.
 */

type Raw = Record<string, unknown>;
const isObject = (v: unknown): v is Raw => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const round3 = (n: number) => Math.round(n * 1000) / 1000;
const clamp = (n: number, [lo, hi]: readonly [number, number]) => round3(Math.min(hi, Math.max(lo, n)));
const PERSON_ID = /^[0-9a-f]{24}$/i;

function cropOf(v: unknown): PictureCrop | undefined {
  if (!isObject(v)) return undefined;
  const edge = (x: unknown) => (finite(x) ? clamp(x, LIMITS.crop) : 0);
  const c = { t: edge(v.t), r: edge(v.r), b: edge(v.b), l: edge(v.l) };
  // Each pair of opposite edges keeps at least a tenth of the picture.
  if (c.l + c.r > 0.9) { const k = 0.9 / (c.l + c.r); c.l = round3(c.l * k); c.r = round3(c.r * k); }
  if (c.t + c.b > 0.9) { const k = 0.9 / (c.t + c.b); c.t = round3(c.t * k); c.b = round3(c.b * k); }
  return c.t || c.r || c.b || c.l ? c : undefined;
}

/** A clean picture, or undefined when nothing in it changes the picture. */
export function sanitizePicture(v: unknown, kind: 'camera' | 'screen' = 'camera'): Picture | undefined {
  if (!isObject(v)) return undefined;
  const p: Picture = {};
  for (const k of COLOR_KEYS) {
    const x = v[k];
    if (finite(x) && clamp(x, LIMITS[k]) !== 0) p[k] = clamp(x, LIMITS[k]);
  }
  if (Array.isArray(v.wb) && v.wb.length === 3 && v.wb.every(finite)) {
    const wb = (v.wb as number[]).map((g) => clamp(g, LIMITS.wb)) as [number, number, number];
    if (wb.some((g) => g !== 1)) p.wb = wb;
  }
  if (v.rotate === 90 || v.rotate === 180 || v.rotate === 270) p.rotate = v.rotate;
  if (v.flipH === true) p.flipH = true;
  if (v.flipV === true) p.flipV = true;
  const crop = cropOf(v.crop);
  if (crop) p.crop = crop;
  if (finite(v.zoom) && clamp(v.zoom, LIMITS.zoom) !== 1) p.zoom = clamp(v.zoom, LIMITS.zoom);
  if (finite(v.fx) && clamp(v.fx, [0, 1]) !== 0.5) p.fx = clamp(v.fx, [0, 1]);
  if (finite(v.fy) && clamp(v.fy, [0, 1]) !== 0.5) p.fy = clamp(v.fy, [0, 1]);
  // A background is for a camera only (utils/background.ts).
  const bg = kind === 'camera' ? cleanBackground(v.bg) : undefined;
  if (bg) p.bg = bg;
  // A look is for a camera only (utils/looks.ts): a screen's text and slides keep their own colours.
  const look = kind === 'camera' ? cleanLook(v.look) : undefined;
  if (look) p.look = look;
  const grade = cleanGrade(v.grade);
  if (grade) p.grade = grade;
  const effects = cleanEffects(v.effects);
  if (effects) p.effects = effects;
  if (isSteady(v.steady)) p.steady = v.steady;
  const follow = cleanFollow(v.follow);
  if (follow) p.follow = follow;
  const mask = cleanMask(v.mask);
  if (mask) p.mask = mask;
  return Object.keys(p).length ? p : undefined;
}

/** A person's camera and screen settings, or undefined when neither changes anything. */
export function sanitizePersonPicture(v: unknown): PersonPicture | undefined {
  if (!isObject(v)) return undefined;
  const camera = sanitizePicture(v.camera);
  const screen = sanitizePicture(v.screen, 'screen');
  return camera || screen ? { ...(camera ? { camera } : {}), ...(screen ? { screen } : {}) } : undefined;
}

/** Per added source (keyed by its recording id): settings that replace the person's own there. */
export function sanitizeBySource(v: unknown): Record<string, PersonPicture> | undefined {
  if (!isObject(v)) return undefined;
  const out: Record<string, PersonPicture> = {};
  for (const [key, value] of Object.entries(v).slice(0, 50)) {
    if (!PERSON_ID.test(key)) continue;
    const pic = sanitizePersonPicture(value);
    if (pic) out[key.toLowerCase()] = pic;
  }
  return Object.keys(out).length ? out : undefined;
}

/** Punch-ins kept inside the source axis (`extent` seconds), at least a tenth of a second long, sorted by start. */
export function sanitizeZooms(v: unknown, extent: number): EditZoom[] {
  if (!Array.isArray(v)) return [];
  const used = new Set<string>();
  const out: EditZoom[] = [];
  for (const item of v.slice(0, MAX_ZOOMS)) {
    if (!isObject(item) || !finite(item.start) || !finite(item.end) || !finite(item.scale)) continue;
    const start = clamp(item.start, [0, extent]);
    const end = clamp(item.end, [0, extent]);
    if (end - start < 0.1) continue;
    let id = typeof item.id === 'string' && /^[\w-]{1,40}$/.test(item.id) ? item.id : '';
    while (!id || used.has(id)) id = randomUUID().slice(0, 8);
    used.add(id);
    const z: EditZoom = { id, start, end, scale: clamp(item.scale, LIMITS.punch) };
    if (typeof item.person === 'string' && PERSON_ID.test(item.person)) z.person = item.person.toLowerCase();
    if (finite(item.fx)) z.fx = clamp(item.fx, [0, 1]);
    if (finite(item.fy)) z.fy = clamp(item.fy, [0, 1]);
    if (finite(item.ease) && item.ease > 0) z.ease = clamp(item.ease, LIMITS.ease);
    out.push(z);
  }
  return out.sort((a, b) => a.start - b.start);
}
