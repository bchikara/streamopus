/**
 * Clips from other takes and added files of the show (the media bin's
 * commands). Pure rules on top of lib/edit/doc.ts; checked by
 * lib/edit/__checks__/sources.check.mjs.
 *
 * Every source sits on its own slot of the one SOURCE axis (doc.ts
 * SOURCE_STRIDE): adding a source gives it the next free slot, and its clips
 * are ordinary clips there. Like the take itself, each moment of a source
 * plays at most once, so adding a source that is already in the edit adds
 * only what is not used yet, and what was removed from it can be brought back
 * like any cut.
 *
 * Behaviour from the editors people know:
 * - Add at the playhead inserts and ripples (Final Cut's Insert, Resolve's
 *   Smart Insert): a clip under the playhead is split and the rest moves on.
 * - Add to the end appends (Final Cut's Append, Resolve's Append at End).
 * - Replace puts the new source in the clip's place at the clip's length, as
 *   Clipchamp's drag-to-replace and Premiere's Replace do; a shorter source is
 *   used whole and what follows closes up (no frozen frame is made).
 */

import { clipLength, locate, MIN_CLIP_SEC, newClipId, rangesOf, round3, SOURCE_STRIDE, spans, splitAt, totalLength, type EditClip, type EditDoc, type EditSourceRef, type SourceRange } from './doc';
import { newLayoutId } from './layouts';

/** The most added sources one edit may hold (backend utils/editSchema.ts MAX_SOURCES). */
export const MAX_SOURCES = 50;
const EPS = 0.0005;
/** Closer than this to where two clips meet, an insert goes there instead of splitting off a sliver. */
const NEAR_EDGE_SEC = 0.1;

export type Placed = { doc: EditDoc; /** EDITED time the new material starts at. */ at: number; /** Seconds added. */ seconds: number };

/** The source this recording is in the edit as, or undefined. */
export const refOf = (doc: EditDoc, id: string): EditSourceRef | undefined => doc.sources?.find((s) => s.id === id);

/** The source a clip plays from: null for the edit's own take, else the recording id. */
export function clipSource(doc: EditDoc, clip: EditClip): string | null {
  return doc.sources?.find((s) => clip.start >= s.at - EPS && clip.start < s.at + s.dur)?.id ?? null;
}

/** The first free slot on the source axis, or null when the edit holds as many sources as it may. */
function freeSlot(doc: EditDoc): number | null {
  const used = new Set((doc.sources ?? []).map((s) => Math.round(s.at / SOURCE_STRIDE)));
  for (let k = 1; k <= MAX_SOURCES; k++) if (!used.has(k)) return k * SOURCE_STRIDE;
  return null;
}

/**
 * The document with this recording among its sources (unchanged when it already is). A new source
 * starts in a grid of its own people, so it does not inherit the layout of whatever played before it.
 */
export function withSource(doc: EditDoc, id: string, dur: number): { doc: EditDoc; ref: EditSourceRef } | null {
  const have = refOf(doc, id);
  if (have) return { doc, ref: have };
  const at = freeSlot(doc);
  if (at === null || !(dur >= MIN_CLIP_SEC) || dur >= SOURCE_STRIDE) return null;
  const ref = { id, at, dur: round3(dur) };
  const layouts = doc.layouts.some((l) => l.at >= at - EPS && l.at < at + dur) ? doc.layouts : [...doc.layouts, { id: newLayoutId(), at, kind: 'grid' as const }].sort((a, b) => a.at - b.at);
  return { doc: { ...doc, layouts, sources: [...(doc.sources ?? []), ref] }, ref };
}

/** The parts of a source no clip shows yet, in source order, each long enough to keep. */
export function unusedParts(doc: EditDoc, range: Pick<SourceRange, 'at' | 'end'>): Array<{ start: number; end: number }> {
  const inside = doc.clips.filter((c) => c.end > range.at + EPS && c.start < range.end - EPS).sort((a, b) => a.start - b.start);
  const out: Array<{ start: number; end: number }> = [];
  let at = range.at;
  for (const c of inside) {
    if (c.start - at >= MIN_CLIP_SEC) out.push({ start: round3(at), end: round3(c.start) });
    at = Math.max(at, c.end);
  }
  if (range.end - at >= MIN_CLIP_SEC) out.push({ start: round3(at), end: round3(range.end) });
  return out;
}

/** Where in the clip list something inserted at an edited time goes, with the clip under it split when the time is inside it. */
export function openAt(doc: EditDoc, edited: number): { doc: EditDoc; index: number; at: number } {
  const all = spans(doc);
  const total = totalLength(doc);
  if (all.length === 0 || edited >= total - NEAR_EDGE_SEC) return { doc, index: doc.clips.length, at: total };
  const hit = locate(doc, edited);
  if (!hit) return { doc, index: doc.clips.length, at: total };
  if (edited - hit.from < NEAR_EDGE_SEC) return { doc, index: hit.index, at: hit.from };
  if (hit.to - edited < NEAR_EDGE_SEC) return { doc, index: hit.index + 1, at: hit.to };
  const split = splitAt(doc, edited);
  return split ? { doc: split, index: hit.index + 1, at: round3(edited) } : { doc, index: hit.index + 1, at: hit.to };
}

/**
 * Puts what is not used yet of a source into the edit: at an edited time (inserted, what follows
 * moves on) or at the end. Null when nothing of it is left to add or the edit cannot hold another source.
 */
export function addSource(doc: EditDoc, id: string, dur: number, where: { edited: number } | 'end'): Placed | null {
  const made = withSource(doc, id, dur);
  if (!made) return null;
  const parts = unusedParts(made.doc, { at: made.ref.at, end: made.ref.at + made.ref.dur });
  if (parts.length === 0) return null;
  const open = where === 'end' ? { doc: made.doc, index: made.doc.clips.length, at: totalLength(made.doc) } : openAt(made.doc, where.edited);
  const clips = [...open.doc.clips];
  clips.splice(open.index, 0, ...parts.map((p) => ({ id: newClipId(), ...p })));
  return { doc: { ...open.doc, clips }, at: open.at, seconds: round3(parts.reduce((s, p) => s + p.end - p.start, 0)) };
}

/** Adds a source in front of the clip at `index` of the play order (a drop on the timeline between two clips). */
export function addSourceAtIndex(doc: EditDoc, id: string, dur: number, index: number): Placed | null {
  const all = spans(doc);
  const at = index >= all.length ? totalLength(doc) : all[Math.max(0, index)].from;
  return addSource(doc, id, dur, index >= all.length ? 'end' : { edited: at });
}

/**
 * The clip `clipId` replaced by a source, at the clip's place and (when the source is long enough)
 * its length, from the start of what is not used yet of the source. Null when the clip is gone, the
 * source is the one the clip already plays, or nothing of the source is left to use.
 */
export function replaceClip(doc: EditDoc, clipId: string, id: string, dur: number): (Placed & { shorter: boolean }) | null {
  const index = doc.clips.findIndex((c) => c.id === clipId);
  if (index < 0) return null;
  const old = doc.clips[index];
  const made = withSource(doc, id, dur);
  if (!made || (old.start >= made.ref.at - EPS && old.start < made.ref.at + made.ref.dur)) return null;
  // The same time in the edit (a clip at 2x or a freeze frame fills its edited length, not its source length).
  const want = clipLength(old);
  const pieces: EditClip[] = [];
  let got = 0;
  for (const p of unusedParts(made.doc, { at: made.ref.at, end: made.ref.at + made.ref.dur })) {
    if (got >= want - EPS) break;
    const end = round3(Math.min(p.end, p.start + (want - got)));
    if (end - p.start < MIN_CLIP_SEC) break;
    pieces.push({ id: pieces.length ? newClipId() : old.id, start: p.start, end });
    got += end - p.start;
  }
  if (pieces.length === 0) return null;
  const clips = [...made.doc.clips];
  clips.splice(index, 1, ...pieces);
  const at = spans(doc)[index].from;
  return { doc: { ...made.doc, clips }, at, seconds: round3(got), shorter: got < want - 0.01 };
}

/** The source a moment of the source axis is in, and the time inside that source's own files. */
export function localOf(doc: EditDoc, duration: number, source: number): { id: string | null; t: number } {
  const all = rangesOf(doc, duration);
  let hit = all[0];
  for (const r of all) if (r.at <= source + EPS && r.at >= hit.at) hit = r;
  return { id: hit.id, t: round3(source - hit.at) };
}
