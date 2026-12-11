/**
 * Markers on an edit's ruler: the pure rules for `doc.markers`.
 *
 * A marker is a note on a moment of the content (Premiere's and Final Cut's
 * markers: add at the playhead with M, rename, colour, move, delete, jump
 * between). It is anchored to SOURCE time, like overlays and layouts, so a cut
 * made earlier slides it along with what it marks, and a cut over it hides it
 * until the cut is brought back.
 *
 * The moments the host marked while recording (Marker model, studio K key)
 * are the edit's first markers. Until the first marker change, `doc.markers`
 * is absent and those are shown; the first change writes the whole list into
 * the document, and from then on the edit owns its markers (an old edit with
 * no `markers` key is stored and hashed exactly as before).
 * Checked by lib/edit/__checks__/timeline-workflow.check.mjs.
 */

import { editedToSource, round3, sourceToEdited, totalLength, type EditDoc, type EditMarker, type MarkerColor } from './doc';

export const MAX_MARKERS = 500;
export const MAX_MARKER_LABEL = 120;
export const MARKER_COLORS: ReadonlyArray<{ id: MarkerColor; hex: string; name: string }> = [
  { id: 'lime', hex: '#C7F000', name: 'Lime' },
  { id: 'red', hex: '#FF3B1F', name: 'Red' },
  { id: 'orange', hex: '#FF9F1C', name: 'Orange' },
  { id: 'blue', hex: '#4C7DFF', name: 'Blue' },
  { id: 'purple', hex: '#9B5CFF', name: 'Purple' },
  { id: 'grey', hex: '#9AA0A8', name: 'Grey' },
];
export const markerHex = (c: MarkerColor | undefined) => MARKER_COLORS.find((x) => x.id === c)?.hex ?? MARKER_COLORS[0].hex;

/** A moment marked in the studio (GET /api/recordings/:id/markers), SOURCE seconds. */
export interface StudioMark { id: string; at: number; label?: string }

let counter = 0;
export const newMarkerId = () => `k${Date.now().toString(36)}${(counter++).toString(36)}`;

/** The markers the edit has: its own once it has any change, else the studio's marks. */
export function markersOf(doc: EditDoc, studio: ReadonlyArray<StudioMark>): EditMarker[] {
  if (doc.markers) return doc.markers;
  return studio.map((m) => ({ id: `m${m.id}`.slice(0, 40).replace(/[^\w-]/g, ''), at: round3(m.at), label: (m.label || 'Marked moment').slice(0, MAX_MARKER_LABEL), color: 'lime' as const }));
}

/** A marker with where it is in the result (EDITED seconds); markers in cut parts are left out. */
export interface PlacedMarker extends EditMarker { edited: number }

export function placedMarkers(doc: EditDoc, studio: ReadonlyArray<StudioMark>): PlacedMarker[] {
  return markersOf(doc, studio)
    .flatMap((m) => { const edited = sourceToEdited(doc, m.at); return edited === null ? [] : [{ ...m, edited }]; })
    .sort((a, b) => a.edited - b.edited);
}

const withMarkers = (doc: EditDoc, markers: EditMarker[]): EditDoc => ({ ...doc, markers });
const cleanLabel = (label: string) => label.replace(/\s+/g, ' ').trim().slice(0, MAX_MARKER_LABEL);

/** A new marker at an EDITED time. Null when the edit already has as many as it may. */
export function addMarker(doc: EditDoc, studio: ReadonlyArray<StudioMark>, edited: number, label = 'Marker', color: MarkerColor = 'lime'): { doc: EditDoc; id: string } | null {
  const all = markersOf(doc, studio);
  if (all.length >= MAX_MARKERS) return null;
  const at = round3(editedToSource(doc, Math.min(Math.max(0, edited), totalLength(doc))));
  const id = newMarkerId();
  return { doc: withMarkers(doc, [...all, { id, at, label: cleanLabel(label) || 'Marker', color }]), id };
}

/** Renames or recolours a marker. Null when nothing changes. */
export function updateMarker(doc: EditDoc, studio: ReadonlyArray<StudioMark>, id: string, patch: { label?: string; color?: MarkerColor; sponsor?: boolean }): EditDoc | null {
  const all = markersOf(doc, studio);
  const m = all.find((x) => x.id === id);
  if (!m) return null;
  const label = patch.label === undefined ? m.label : cleanLabel(patch.label) || m.label;
  const color = patch.color ?? m.color;
  const sponsor = patch.sponsor === undefined ? Boolean(m.sponsor) : patch.sponsor;
  if (label === m.label && color === m.color && sponsor === Boolean(m.sponsor)) return null;
  return withMarkers(doc, all.map((x) => {
    if (x.id !== id) return x;
    const { sponsor: _was, ...rest } = x;
    return { ...rest, label, ...(color ? { color } : {}), ...(sponsor ? { sponsor: true as const } : {}) };
  }));
}

/** Moves a marker to an EDITED time (it then marks the content shown there). */
export function moveMarker(doc: EditDoc, studio: ReadonlyArray<StudioMark>, id: string, edited: number): EditDoc | null {
  const all = markersOf(doc, studio);
  const m = all.find((x) => x.id === id);
  if (!m) return null;
  const at = round3(editedToSource(doc, Math.min(Math.max(0, edited), totalLength(doc))));
  if (Math.abs(at - m.at) < 0.0005) return null;
  return withMarkers(doc, all.map((x) => (x.id === id ? { ...x, at } : x)));
}

export function removeMarker(doc: EditDoc, studio: ReadonlyArray<StudioMark>, id: string): EditDoc | null {
  const all = markersOf(doc, studio);
  return all.some((x) => x.id === id) ? withMarkers(doc, all.filter((x) => x.id !== id)) : null;
}

/** The next (dir 1) or previous (dir -1) stop after `now` among `times`; null when there is none. */
export function nextStop(times: ReadonlyArray<number>, now: number, dir: 1 | -1): number | null {
  const sorted = [...times].sort((a, b) => a - b);
  if (dir === 1) return sorted.find((t) => t > now + 0.01) ?? null;
  for (let i = sorted.length - 1; i >= 0; i--) if (sorted[i] < now - 0.01) return sorted[i];
  return null;
}
