/**
 * Layout over time: the pure rules for changing `doc.layouts`. An entry says
 * "from this SOURCE second, show people like this", until the next entry, so
 * a section of layout stays on the words it was put on through any cut (the
 * same anchoring as overlays, lib/edit/anchor.ts). Riverside and Descript call
 * these scenes: a layer of blocks under the clips whose boundaries drag, and
 * deleting one merges it into the one before it.
 * Checked by lib/edit/__checks__/compose.check.mjs.
 */

import { layoutAt, round3, type EditDoc, type EditLayout, type LayoutKind } from './doc';
import { pieces, sourceRanges, type Piece } from './anchor';

const EPS = 0.0005;
/** The shortest a section may be dragged to. */
export const MIN_SECTION_SEC = 0.2;

export interface Look { kind: LayoutKind; focus?: string }
/** One stretch of the take with one layout (SOURCE seconds). */
export interface Section extends Look { id: string; start: number; end: number }

let counter = 0;
export const newLayoutId = () => `y${Date.now().toString(36)}${(counter++).toString(36)}`;

export const sameLook = (a: Look, b: Look) => a.kind === b.kind && (a.focus ?? '') === (b.focus ?? '');
const entry = (id: string, at: number, look: Look): EditLayout => ({ id, at: round3(Math.max(0, at)), kind: look.kind, ...(look.focus ? { focus: look.focus } : {}) });

/** In time order, starting at 0, one entry per moment (the later one wins), and no two neighbours showing the same thing. */
export function tidyLayouts(list: ReadonlyArray<EditLayout>): EditLayout[] {
  const sorted = [...list].sort((a, b) => a.at - b.at);
  const out: EditLayout[] = [];
  for (const l of sorted) {
    const prev = out[out.length - 1];
    if (prev && l.at - prev.at < EPS) out[out.length - 1] = { ...l, at: prev.at }; else out.push(l);
  }
  if (out.length === 0) return [{ id: newLayoutId(), at: 0, kind: 'grid' }];
  out[0] = { ...out[0], at: 0 };
  const kept: EditLayout[] = [];
  for (const l of out) if (!kept.length || !sameLook(kept[kept.length - 1], l)) kept.push(l);
  return kept;
}

/** The take as layout sections, in order. */
export function sections(doc: EditDoc, duration: number): Section[] {
  const list = tidyLayouts(doc.layouts);
  return list.map((l, i) => ({ id: l.id, kind: l.kind, focus: l.focus, start: l.at, end: i + 1 < list.length ? list[i + 1].at : Math.max(duration, l.at) }));
}

/** Where a section is seen in the edit (EDITED time); none when all of it was cut. */
export const sectionPieces = (doc: EditDoc, s: Section): Piece[] => pieces(doc, s.start, s.end);

const changed = (doc: EditDoc, layouts: EditLayout[]): EditDoc | null => (JSON.stringify(layouts) === JSON.stringify(doc.layouts) ? null : { ...doc, layouts });

/** Shows `look` between two SOURCE times; what came after it carries on from the end. Null when nothing changes. */
export function setLayoutRange(doc: EditDoc, from: number, to: number, look: Look, duration: number): EditDoc | null {
  const a = Math.max(0, Math.min(from, to));
  const b = Math.min(duration, Math.max(from, to));
  if (b - a < EPS) return null;
  const after = layoutAt(doc, b);
  const outside = tidyLayouts(doc.layouts).filter((l) => l.at < a - EPS || l.at > b + EPS);
  const next = [...outside, entry(newLayoutId(), a, look)];
  if (b < duration - EPS) next.push(entry(outside.some((l) => l.id === after.id) ? newLayoutId() : after.id, b, after));
  return changed(doc, tidyLayouts(next));
}

/** Shows `look` over a stretch of EDITED time (a selected range). */
export function setLayoutEdited(doc: EditDoc, from: number, to: number, look: Look, duration: number): EditDoc | null {
  let next = doc;
  for (const r of sourceRanges(doc, from, to)) next = setLayoutRange(next, r.start, r.end, look, duration) ?? next;
  return next === doc ? null : next;
}

/** One layout for the whole edit. */
export function setLayoutAll(doc: EditDoc, look: Look): EditDoc | null {
  return changed(doc, [entry(doc.layouts[0]?.id ?? newLayoutId(), 0, look)]);
}

/** Changes what one section shows. Neighbours that now show the same thing join it. */
export function setSection(doc: EditDoc, id: string, look: Look): EditDoc | null {
  if (!doc.layouts.some((l) => l.id === id)) return null;
  return changed(doc, tidyLayouts(doc.layouts.map((l) => (l.id === id ? entry(l.id, l.at, look) : l))));
}

/** How far a section's start may be dragged (SOURCE seconds); null for the first section, which starts the take. */
export function boundaryBounds(doc: EditDoc, id: string, duration: number): { min: number; max: number } | null {
  const list = tidyLayouts(doc.layouts);
  const i = list.findIndex((l) => l.id === id);
  if (i <= 0) return null;
  return { min: round3(list[i - 1].at + MIN_SECTION_SEC), max: round3((list[i + 1]?.at ?? duration) - MIN_SECTION_SEC) };
}

/** Moves where a section starts, held between its neighbours. */
export function moveBoundary(doc: EditDoc, id: string, at: number, duration: number): EditDoc | null {
  const bounds = boundaryBounds(doc, id, duration);
  if (!bounds || bounds.max < bounds.min) return null;
  const to = round3(Math.min(bounds.max, Math.max(bounds.min, at)));
  return changed(doc, tidyLayouts(doc.layouts).map((l) => (l.id === id ? { ...l, at: to } : l)));
}

/** Removes a section: the one before it runs on over it (the first one gives way to the next). Null when it is the only one. */
export function removeSection(doc: EditDoc, id: string): EditDoc | null {
  const list = tidyLayouts(doc.layouts);
  if (list.length < 2 || !list.some((l) => l.id === id)) return null;
  return changed(doc, tidyLayouts(list.filter((l) => l.id !== id)));
}

export const LAYOUT_LABEL: Record<LayoutKind, string> = { grid: 'Grid', speaker: 'Speaker', solo: 'Full screen', split: 'Side by side', pip: 'Picture in picture', screen: 'Screen' };
