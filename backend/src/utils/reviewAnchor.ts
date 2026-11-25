import { editedLength, offsetAt, sourceAt, type ClipTiming } from './clipTime';
import { SOURCE_STRIDE } from './editSchema';

/**
 * Review comments on an edit are anchored to SOURCE time (the take's own
 * clock, added sources on their SOURCE_STRIDE slots), the same way markers and
 * overlays are, so a comment stays on the words it was written about when cuts
 * are made earlier in the edit. A comment written on an export is moved onto
 * the source axis through the document the export was rendered from.
 * Mirrors frontend lib/edit/doc.ts (spans, locate, sourceToEdited) and
 * lib/review/anchors.ts. Pure; checked by __checks__/review-anchor.check.ts.
 */

const EPS = 0.0005;
const round3 = (n: number) => Math.round(n * 1000) / 1000;

export interface AnchorClip extends ClipTiming { repeat?: boolean }
export interface AnchorDoc { clips: AnchorClip[]; sources?: Array<{ id: string; at: number; dur: number }> }

interface Span { clip: AnchorClip; from: number; to: number }

function spans(doc: AnchorDoc): Span[] {
  let at = 0;
  return doc.clips.map((clip) => { const from = at; at += editedLength(clip); return { clip, from, to: at }; });
}

const ownsTake = (c: AnchorClip) => typeof c.hold !== 'number' && c.repeat !== true;

/** The SOURCE moment shown at an EDITED time (a boundary belongs to the clip that starts there). */
export function editedToSource(doc: AnchorDoc, edited: number): number {
  const all = spans(doc);
  if (all.length === 0) return 0;
  const t = Math.min(all[all.length - 1].to, Math.max(0, edited));
  const hit = all.find((s) => t < s.to - EPS) ?? all[all.length - 1];
  return round3(sourceAt(hit.clip, t - hit.from));
}

/** Where a SOURCE moment plays in the edit, EDITED seconds; null when it was cut. */
export function sourceToEdited(doc: AnchorDoc, source: number): number | null {
  const all = spans(doc).filter((s) => ownsTake(s.clip));
  const inside = all.find((s) => source >= s.clip.start - EPS && source < s.clip.end - EPS);
  if (inside) return round3(inside.from + (offsetAt(inside.clip, source) ?? 0));
  const atEnd = all.find((s) => Math.abs(source - s.clip.end) <= EPS);
  return atEnd ? round3(atEnd.from + (offsetAt(atEnd.clip, source) ?? 0)) : null;
}

/** False when the anchor's media is no longer in the edit: an added source that was taken out. The take itself (slot 0) is always there. */
export function mediaPresent(doc: AnchorDoc, source: number): boolean {
  const slot = Math.floor((source + EPS) / SOURCE_STRIDE) * SOURCE_STRIDE;
  if (slot === 0) return true;
  return (doc.sources ?? []).some((s) => Math.abs(s.at - slot) <= EPS);
}

export type Placement = { state: 'placed'; at: number; end?: number } | { state: 'cut' } | { state: 'media-removed' };

/**
 * Where a comment anchored at SOURCE `at` (to `end`) shows in a document, shifted by `offset` EDITED seconds
 * (an export of part of the edit starts at its range's start). A range that is partly cut keeps the part that
 * is left; a start that was cut moves to the first moment of the range still seen.
 */
export function placeAnchor(doc: AnchorDoc, at: number, end?: number, offset = 0): Placement {
  if (!mediaPresent(doc, at)) return { state: 'media-removed' };
  const start = sourceToEdited(doc, at);
  if (end === undefined || end <= at) return start === null ? { state: 'cut' } : { state: 'placed', at: round3(start - offset) };
  const seen = spans(doc).filter((s) => ownsTake(s.clip) && s.clip.end > at + EPS && s.clip.start < end - EPS);
  if (seen.length === 0) return { state: 'cut' };
  const from = start ?? round3(seen[0].from + (offsetAt(seen[0].clip, Math.max(at, seen[0].clip.start)) ?? 0));
  const last = seen[seen.length - 1];
  const to = sourceToEdited(doc, end) ?? round3(last.from + (offsetAt(last.clip, Math.min(end, last.clip.end)) ?? 0));
  return { state: 'placed', at: round3(from - offset), end: round3(Math.max(from, to) - offset) };
}
