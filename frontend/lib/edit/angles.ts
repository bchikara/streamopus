/**
 * Multicam: which camera angle is shown, over SOURCE time, and the pure rules for changing it.
 * Mirrors backend utils/angles.ts (the export reads the same switches the same way; checked by
 * lib/edit/__checks__/angles.check.mjs and backend services/export/__checks__/export-multicam.check.ts).
 *
 * Research (Premiere multi-camera, Final Cut multicam clips, DaVinci multicam, Descript automatic
 * multicam, Riverside second camera): every pro editor stores a multicam edit as switch points over a
 * synced source, cuts with 1-9 while playing ("cut and switch"), changes the angle of the section under
 * the playhead without a cut with Option+1-9 ("switch"), shows switches as through edits that roll and
 * delete. The complaints about automatic switching (Descript's feedback board) are too many cuts too
 * close together, cuts on interjections, no wide shot for crosstalk, and re-running it wiping hand fixes.
 *
 * The model:
 *   - `doc.angles`: switches anchored to SOURCE time (like layouts), so they stay on the words they were
 *     put on through cuts, reorders and speed changes. Absent when there are none (an old edit hashes as before).
 *   - `cam` a camera's track id: from `at` that camera fills the frame alone, and its person keeps that
 *     camera afterwards. `cam` EVERYONE: back to the layout row, each person on the camera they last had.
 *   - Before the first switch nothing changes; a switch to a camera not in the take, or of a hidden person, is EVERYONE.
 * Angles: every camera of every person shown, in the take's order of people, main camera first. A room
 * or wide camera is a person with a picture and no voice heard (a multitrack file given to "Room").
 */

import type { EditSource, MediaRef, SourcePerson } from './api';
import { round3, type EditDoc, type EditLayout } from './doc';
import { followSpeaker, type FollowOptions, type Talk } from './follow';

export const EVERYONE = '*';
export const MAX_ANGLES = 1000;
/** The shortest a switch may be dragged next to its neighbour. */
export const MIN_ANGLE_SEC = 0.2;
const EPS = 0.0005;

export interface EditAngle { id: string; at: number; cam: string }
/** One camera of the take. `key`: its number key (1-9), 0 when past nine. `wide`: the person has no voice heard (a room camera). */
export interface Angle { cam: string; personId: string; name: string; label: string; ref: MediaRef; index: number; key: number; wide: boolean }
export interface Shot { solo?: string; cams: Map<string, string> }

let counter = 0;
export const newAngleId = () => `a${Date.now().toString(36)}${(counter++).toString(36)}`;

const voiced = (p: SourcePerson) => Boolean(p.audio || p.video?.hasAudio);

/** Every camera of the people shown, main camera first per person. */
export function anglesOf(people: ReadonlyArray<SourcePerson>, doc: Pick<EditDoc, 'people'>): Angle[] {
  const out: Angle[] = [];
  for (const p of people) {
    if (!p.video || doc.people[p.id]?.hidden === true) continue;
    const cams = [p.video, ...(p.angles ?? [])];
    const wide = !voiced(p) || doc.people[p.id]?.muted === true;
    cams.forEach((ref, index) => {
      const n = out.length + 1;
      out.push({ cam: ref.trackId, personId: p.id, name: p.name, label: cams.length > 1 ? `${p.name} ${index + 1}` : p.name, ref, index, key: n <= 9 ? n : 0, wide });
    });
  }
  return out;
}

/** True when the take has more than one way to film someone: a person with several cameras, or a room camera beside people. */
export function isMulticam(source: Pick<EditSource, 'people'>): boolean {
  const people = source.people.filter((p) => p.video);
  return people.some((p) => (p.angles?.length ?? 0) > 0) || (people.length > 1 && people.some((p) => !voiced(p)));
}

export const ownersOf = (angles: ReadonlyArray<Angle>): Map<string, string> => new Map(angles.map((a) => [a.cam, a.personId]));
export const sortedAngles = (list: ReadonlyArray<EditAngle> | undefined): EditAngle[] => [...(list ?? [])].sort((a, b) => a.at - b.at);

/** The shot at a SOURCE time (backend utils/angles.ts shotAt). */
export function shotAt(sorted: ReadonlyArray<EditAngle>, owners: ReadonlyMap<string, string>, source: number): Shot {
  const cams = new Map<string, string>();
  let solo: string | undefined;
  for (const a of sorted) {
    if (a.at > source + EPS) break;
    const person = owners.get(a.cam);
    if (person) { cams.set(person, a.cam); solo = person; } else solo = undefined;
  }
  return solo ? { solo, cams } : { cams };
}

/** The shot of a source's people at a SOURCE time (no switches: nobody alone, everyone on their main camera). */
export function shotIn(people: ReadonlyArray<SourcePerson>, doc: EditDoc, source: number): Shot {
  if (!doc.angles?.length) return { cams: new Map() };
  return shotAt(sortedAngles(doc.angles), ownersOf(anglesOf(people, doc)), source);
}

/** The layout shown under a shot: one person alone on a switch to their camera, else the layout row's. */
export const shownLayout = (layout: EditLayout, shot: Shot): { kind: EditLayout['kind']; focus?: string } => (shot.solo ? { kind: 'solo', focus: shot.solo } : { kind: layout.kind, focus: layout.focus });

/** The switch whose section a SOURCE moment is in (null before the first). */
export function angleAt(doc: Pick<EditDoc, 'angles'>, source: number): EditAngle | null {
  let hit: EditAngle | null = null;
  for (const a of sortedAngles(doc.angles)) if (a.at <= source + EPS) hit = a;
  return hit;
}

/** In time order, one per moment (the later wins), no switch repeating the one before, no leading Everyone (the server's rule). */
export function tidyAngles(list: ReadonlyArray<EditAngle>): EditAngle[] {
  const byAt: EditAngle[] = [];
  for (const a of sortedAngles(list)) {
    const at = round3(Math.max(0, a.at));
    const prev = byAt[byAt.length - 1];
    if (prev && Math.abs(prev.at - at) < EPS) byAt[byAt.length - 1] = { ...a, at: prev.at }; else byAt.push({ ...a, at });
  }
  const out: EditAngle[] = [];
  for (const a of byAt) if (out.length ? out[out.length - 1].cam !== a.cam : a.cam !== EVERYONE) out.push(a);
  return out.slice(0, MAX_ANGLES);
}

/** The document with these switches (the key left out when there are none). Null when nothing changes. */
export function withAngles(doc: EditDoc, list: ReadonlyArray<EditAngle>): EditDoc | null {
  const angles = tidyAngles(list);
  if (JSON.stringify(angles) === JSON.stringify(doc.angles ?? [])) return null;
  const { angles: _old, ...rest } = doc;
  return angles.length ? { ...rest, angles } : rest;
}

/** Cut and switch: from SOURCE moment `at` the camera `cam` (or EVERYONE), until the next switch. */
export function cutTo(doc: EditDoc, at: number, cam: string): EditDoc | null {
  const list = (doc.angles ?? []).filter((a) => Math.abs(a.at - at) >= EPS);
  return withAngles(doc, [...list, { id: newAngleId(), at: round3(at), cam }]);
}

/** Switch: the section under `at` shows `cam` instead, with no new cut (a section before any switch gets one at `from`). */
export function switchAt(doc: EditDoc, at: number, cam: string, from = 0): EditDoc | null {
  const hit = angleAt(doc, at);
  if (!hit) return cutTo(doc, from, cam);
  return withAngles(doc, (doc.angles ?? []).map((a) => (a.id === hit.id ? { ...a, cam } : a)));
}

/** How far a switch may be dragged (SOURCE seconds): between its neighbours, never past `end`. */
export function angleBounds(doc: EditDoc, id: string, start: number, end: number): { min: number; max: number } | null {
  const list = sortedAngles(doc.angles);
  const i = list.findIndex((a) => a.id === id);
  if (i < 0) return null;
  const prev = list[i - 1];
  const next = list[i + 1];
  return { min: round3((prev && prev.at >= start ? prev.at : start) + MIN_ANGLE_SEC), max: round3((next && next.at <= end ? next.at : end) - MIN_ANGLE_SEC) };
}

/** Moves a switch (a roll edit: the shot before it gets longer or shorter), held between its neighbours. */
export function moveAngle(doc: EditDoc, id: string, at: number, start: number, end: number): EditDoc | null {
  const b = angleBounds(doc, id, start, end);
  if (!b || b.max < b.min) return null;
  const to = round3(Math.min(b.max, Math.max(b.min, at)));
  return withAngles(doc, (doc.angles ?? []).map((a) => (a.id === id ? { ...a, at: to } : a)));
}

/** Removes a switch: the shot before it runs on. */
export function removeAngle(doc: EditDoc, id: string): EditDoc | null {
  if (!(doc.angles ?? []).some((a) => a.id === id)) return null;
  return withAngles(doc, (doc.angles ?? []).filter((a) => a.id !== id));
}

/** Removes every switch between two SOURCE times (one source's slot: the edit's own take is 0 to its length). */
export function clearAngles(doc: EditDoc, start: number, end: number): EditDoc | null {
  return withAngles(doc, (doc.angles ?? []).filter((a) => a.at < start - EPS || a.at >= end - EPS));
}

/** One shot of the row: a stretch of SOURCE time on one camera; `id` null before the first switch (not movable). */
export interface AngleSection { id: string | null; cam: string; start: number; end: number }

/** The stretch from `start` to `end` (one source's slot) as shots, in order. */
export function angleSections(doc: EditDoc, start: number, end: number): AngleSection[] {
  const inside = sortedAngles(doc.angles).filter((a) => a.at >= start - EPS && a.at < end - EPS);
  const out: AngleSection[] = [];
  const before = angleAt(doc, start - EPS * 2);
  if (!inside.length || inside[0].at > start + EPS) out.push({ id: null, cam: before?.cam ?? EVERYONE, start, end: inside[0]?.at ?? end });
  inside.forEach((a, i) => out.push({ id: a.id, cam: a.cam, start: a.at, end: inside[i + 1]?.at ?? end }));
  return out;
}

export interface AutoOptions extends Pick<FollowOptions, 'minShot' | 'lead'> {
  /** One person talking this long is shown from another of their cameras (or the wide) at their next phrase. */
  vary: number;
}
export const AUTO_DEFAULTS: AutoOptions = { minShot: 2.5, lead: 0.25, vary: 10 };

/** Another camera for someone who has held the picture `vary` seconds: their next camera, then the wide ones, in turn. */
function rotation(angles: ReadonlyArray<Angle>, person: string): string[] {
  return [...angles.filter((a) => a.personId === person).map((a) => a.cam), ...angles.filter((a) => a.wide && a.personId !== person).map((a) => a.cam)];
}

/**
 * Switches that follow who is talking in the edit's own take (`duration` long): the speaker's camera, the
 * wide camera (else the layout) while people talk over each other or trade quick lines, and on a long
 * monologue another angle every `vary` seconds at the start of a phrase. The shot rules are Follow the
 * speaker's (lib/edit/follow.ts): every shot held at least `minShot`, interjections ignored, the cut a
 * moment before the first word, so nothing flaps. Plain switches the person can change after. Null when
 * nobody is heard.
 */
export function autoAngles(talks: ReadonlyArray<Talk>, angles: ReadonlyArray<Angle>, duration: number, options: Partial<AutoOptions> = {}): EditAngle[] | null {
  const opts = { ...AUTO_DEFAULTS, ...options };
  const made = followSpeaker(talks, duration, { minShot: opts.minShot, lead: opts.lead, max: MAX_ANGLES / 2 });
  if (!made) return null;
  const wide = angles.find((a) => a.wide)?.cam ?? EVERYONE;
  const out: EditAngle[] = [];
  const push = (at: number, cam: string) => out.push({ id: newAngleId(), at: round3(at), cam });
  for (const s of made.shots) {
    const own = angles.find((a) => a.personId === s.who && a.index === 0);
    if (s.who === '*' || !own) { push(s.start, wide); continue; }
    push(s.start, own.cam);
    const turn = rotation(angles, s.who);
    if (turn.length < 2) continue;
    let last = s.start;
    let k = 0;
    for (const t of talks) {
      const at = t.start - opts.lead;
      if (t.person !== s.who || at < last + opts.vary || at > s.end - opts.minShot) continue;
      k = (k + 1) % turn.length;
      push(at, turn[k]);
      last = at;
    }
  }
  return tidyAngles(out);
}
