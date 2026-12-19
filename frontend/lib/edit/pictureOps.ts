import { cleanBackground } from './background';
import type { EditDoc } from './doc';
import { cleanFollow, isSteady } from './keepInFrame';
import { cleanEffects, cleanGrade } from './grade';
import { cleanLook } from './looks';
import { cleanMask } from './shapeMask';
import { COLOR_KEYS, LIMITS, MAX_ZOOMS, type EditZoom, type Picture } from './picture';

/**
 * Reading and changing picture settings and punch-ins in the document (types and maths in
 * picture.ts). Settings are stored the way the server cleans them (backend utils/pictureSchema.ts):
 * neutral values are left out and an empty picture is removed, so Reset gives back the very
 * document the edit had before (same docHash).
 */

export type PictureKind = 'camera' | 'screen';

const round3 = (n: number) => Math.round(n * 1000) / 1000;
const clamp = (n: number, [lo, hi]: readonly [number, number]) => round3(Math.min(hi, Math.max(lo, n)));

/** A picture with neutral values left out, or undefined when nothing is set. */
export function cleanPicture(p: Picture | undefined): Picture | undefined {
  if (!p) return undefined;
  const out: Picture = {};
  for (const k of COLOR_KEYS) { const v = p[k]; if (typeof v === 'number' && clamp(v, LIMITS[k]) !== 0) out[k] = clamp(v, LIMITS[k]); }
  if (p.wb && p.wb.some((g) => clamp(g, LIMITS.wb) !== 1)) out.wb = p.wb.map((g) => clamp(g, LIMITS.wb)) as [number, number, number];
  if (p.rotate) out.rotate = p.rotate;
  if (p.flipH) out.flipH = true;
  if (p.flipV) out.flipV = true;
  const c = p.crop;
  if (c && (c.t || c.r || c.b || c.l)) out.crop = { t: clamp(c.t, LIMITS.crop), r: clamp(c.r, LIMITS.crop), b: clamp(c.b, LIMITS.crop), l: clamp(c.l, LIMITS.crop) };
  if (typeof p.zoom === 'number' && clamp(p.zoom, LIMITS.zoom) !== 1) out.zoom = clamp(p.zoom, LIMITS.zoom);
  if (typeof p.fx === 'number' && clamp(p.fx, [0, 1]) !== 0.5) out.fx = clamp(p.fx, [0, 1]);
  if (typeof p.fy === 'number' && clamp(p.fy, [0, 1]) !== 0.5) out.fy = clamp(p.fy, [0, 1]);
  const bg = cleanBackground(p.bg);
  if (bg) out.bg = bg;
  const look = cleanLook(p.look);
  if (look) out.look = look;
  const grade = cleanGrade(p.grade);
  if (grade) out.grade = grade;
  const effects = cleanEffects(p.effects);
  if (effects) out.effects = effects;
  if (isSteady(p.steady)) out.steady = p.steady;
  const follow = cleanFollow(p.follow);
  if (follow) out.follow = follow;
  const mask = cleanMask(p.mask);
  if (mask) out.mask = mask;
  return Object.keys(out).length ? out : undefined;
}

/** True when the person has their own settings for this added source (`src`: its recording id). */
export const hasOwnFor = (doc: EditDoc, personId: string, src: string | null): boolean => Boolean(src && doc.people[personId]?.bySource?.[src]);

/** The settings a person's picture is drawn with in a source (`src`: an added source's id, null for the edit's take). */
export function pictureOf(doc: EditDoc, personId: string, kind: PictureKind, src: string | null = null): Picture | undefined {
  const p = doc.people[personId];
  if (!p) return undefined;
  const own = src ? p.bySource?.[src] : undefined;
  return own ? own[kind] : p[kind];
}

/**
 * Replaces a person's camera or screen settings, for every source (`src` null) or for one added
 * source only. `own`: for an added source, whether it keeps settings of its own (false folds it
 * back into the person's settings everywhere).
 */
export function setPicture(doc: EditDoc, personId: string, kind: PictureKind, next: Picture | undefined, src: string | null = null): EditDoc {
  const person = { ...doc.people[personId] };
  // A background and a look are for a camera only (background.ts, looks.ts).
  const clean = cleanPicture(kind === 'screen' && (next?.bg || next?.look) ? { ...next, bg: undefined, look: undefined } : next);
  if (src && person.bySource?.[src]) {
    const bySource = { ...person.bySource, [src]: { ...person.bySource[src], [kind]: clean } };
    if (!clean) delete bySource[src][kind];
    person.bySource = bySource;
  } else if (clean) person[kind] = clean;
  else delete person[kind];
  return withPerson(doc, personId, person);
}

/** Gives an added source settings of its own (a copy of the person's), or drops them (`own` false). */
export function setOwnFor(doc: EditDoc, personId: string, src: string, own: boolean): EditDoc {
  const person = { ...doc.people[personId] };
  const bySource = { ...person.bySource };
  if (own) bySource[src] = { ...(person.camera ? { camera: person.camera } : {}), ...(person.screen ? { screen: person.screen } : {}) };
  else delete bySource[src];
  if (Object.keys(bySource).length) person.bySource = bySource;
  else delete person.bySource;
  return withPerson(doc, personId, person);
}

/* --------------------------------------------------------------- punch-ins */

let counter = 0;
const newZoomId = () => `z${Date.now().toString(36)}${(counter++).toString(36)}`;

/** The doc with this person's entry, left out when it holds nothing (so Reset gives back the same document). */
function withPerson(doc: EditDoc, personId: string, person: EditDoc['people'][string]): EditDoc {
  const people = { ...doc.people };
  if (Object.keys(person).length) people[personId] = person;
  else delete people[personId];
  return { ...doc, people };
}

function withZooms(doc: EditDoc, zooms: EditZoom[]): EditDoc {
  const next = { ...doc };
  if (zooms.length) next.zooms = [...zooms].sort((a, b) => a.start - b.start);
  else delete next.zooms;
  return next;
}

/** Adds a punch-in over SOURCE seconds `start`..`end`; null when there is no room for one. */
export function addZoom(doc: EditDoc, z: Omit<EditZoom, 'id'>): { doc: EditDoc; id: string } | null {
  if ((doc.zooms?.length ?? 0) >= MAX_ZOOMS || z.end - z.start < 0.1) return null;
  const id = newZoomId();
  const zoom: EditZoom = { id, start: round3(z.start), end: round3(z.end), scale: clamp(z.scale, LIMITS.punch) };
  if (z.person) zoom.person = z.person;
  if (typeof z.fx === 'number') zoom.fx = clamp(z.fx, [0, 1]);
  if (typeof z.fy === 'number') zoom.fy = clamp(z.fy, [0, 1]);
  if (z.ease && z.ease > 0) zoom.ease = clamp(z.ease, LIMITS.ease);
  return { doc: withZooms(doc, [...(doc.zooms ?? []), zoom]), id };
}

/** Changes one punch-in (a `person` or `ease` set to undefined is removed). */
export function updateZoom(doc: EditDoc, id: string, patch: Partial<Omit<EditZoom, 'id'>>): EditDoc {
  return withZooms(doc, (doc.zooms ?? []).map((z) => {
    if (z.id !== id) return z;
    const next: EditZoom = { ...z, ...patch };
    next.scale = clamp(next.scale, LIMITS.punch);
    next.start = round3(next.start);
    next.end = round3(Math.max(next.start + 0.1, next.end));
    if (!next.person) delete next.person;
    if (!next.ease || next.ease <= 0) delete next.ease;
    else next.ease = clamp(next.ease, LIMITS.ease);
    if (next.fx === undefined) delete next.fx;
    if (next.fy === undefined) delete next.fy;
    return next;
  }));
}

export function removeZoom(doc: EditDoc, id: string): EditDoc {
  return withZooms(doc, (doc.zooms ?? []).filter((z) => z.id !== id));
}
