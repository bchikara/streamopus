/**
 * Copy, paste and duplicate clips, and Lift (delete leaving a gap).
 *
 * Repeats. An edit used to play each moment of a take once. A copied clip now plays its stretch again as a
 * `repeat`: the clip that was there first still "keeps" that stretch, and every rule that answers "is this moment
 * in the edit, and where" (what was removed, the transcript, sounds and markers kept with a moment) looks only at
 * the keeping clips (doc.ts ownsTake), so those answers stay single and plain. What a repeat shows and says is
 * shown again wherever it plays: layers, punch-ins and captions follow the take's time, so they come along with
 * the copy, in the preview and in the export alike. Deleting words in the transcript cuts the clip that keeps
 * them, never a repeat (each copy is its own instance). A repeat whose original is deleted becomes the keeping clip
 * (doc.ts settleRepeats), so nothing ever plays while the transcript calls it removed.
 *
 * Paste puts the copies at the playhead (Premiere's Paste Insert, CapCut's paste): between two clips when the
 * playhead is on a cut, else the clip under it is split there; what follows moves later. Duplicate puts them right
 * after the last picked clip (CapCut and Clipchamp's Duplicate). A copy plays its own sound: a detached clip's copy
 * is heard on the clip, since its sound row belongs to the original.
 *
 * Lift (Premiere's Lift and Delete, as against Ripple Delete / Extract): the clip goes and its time stays as a gap
 * (a `hold` clip with `gap`), black and silent, so nothing after it moves. Gaps next to each other become one.
 * Deleting a gap closes it up. Checked by lib/edit/__checks__/clip-copy.check.mjs.
 */

import { clampGap, clipLength, deleteRange, isGap, locate, newClipId, round3, spans, splitAt, type EditClip, type EditDoc } from './doc';
import { isFreeze } from './clipTime';

/** The most clips one edit may hold (backend utils/editSchema.ts MAX_CLIPS). */
const MAX_CLIPS = 2000;
const EPS = 0.0005;

export type ClipResult = { ok: true; doc: EditDoc; ids: string[] } | { ok: false; message: string };

/** The picked clips in play order, as they would be put on the clipboard (ids are given when pasted). */
export function copyClips(doc: EditDoc, ids: ReadonlyArray<string>): EditClip[] {
  const want = new Set(ids);
  return doc.clips.filter((c) => want.has(c.id)).map((c) => ({ ...c }));
}

/** A copy as it goes into the edit: a new id, a repeat (unless it shows no stretch), its own sound. */
function fresh(c: EditClip): EditClip {
  const { audio, repeat: _r, ...rest } = c;
  const out: EditClip = { ...rest, id: newClipId(), ...(isFreeze(c) ? {} : { repeat: true }) };
  if (audio) {
    const { detached: _d, ...sound } = audio;
    if (Object.keys(sound).length) out.audio = sound;
  }
  return out;
}

function insertAt(doc: EditDoc, index: number, copied: ReadonlyArray<EditClip>): ClipResult {
  if (!copied.length) return { ok: false, message: 'Nothing is copied.' };
  if (doc.clips.length + copied.length > MAX_CLIPS) return { ok: false, message: `An edit can hold up to ${MAX_CLIPS} clips.` };
  const made = copied.map(fresh);
  const clips = [...doc.clips];
  clips.splice(Math.max(0, Math.min(index, clips.length)), 0, ...made);
  return { ok: true, doc: { ...doc, clips }, ids: made.map((c) => c.id) };
}

/** Puts copied clips at an EDITED time: on a cut they go between its clips; inside a clip, it is split there first. */
export function pasteClips(doc: EditDoc, copied: ReadonlyArray<EditClip>, at: number): ClipResult {
  const hit = locate(doc, at);
  if (!hit) return insertAt(doc, 0, copied);
  if (at <= hit.from + EPS) return insertAt(doc, hit.index, copied);
  if (at >= hit.to - EPS) return insertAt(doc, hit.index + 1, copied);
  const split = splitAt(doc, at);
  // Too close to an edge to split: the copies go on the nearer side of the clip.
  if (!split) return insertAt(doc, at - hit.from < hit.to - at ? hit.index : hit.index + 1, copied);
  return insertAt(split, hit.index + 1, copied);
}

/** Copies of the picked clips right after the last of them, in their play order. */
export function duplicateClips(doc: EditDoc, ids: ReadonlyArray<string>): ClipResult {
  const want = new Set(ids);
  const last = doc.clips.reduce((m, c, i) => (want.has(c.id) ? i : m), -1);
  if (last < 0) return { ok: false, message: 'Select a clip to duplicate.' };
  return insertAt(doc, last + 1, copyClips(doc, ids));
}

/** A gap `sec` long, held on `at` (the moment of the take that was there, so layers on it stay, as a title on an upper track does in Premiere). */
export const gapClip = (at: number, sec: number): EditClip => ({ id: newClipId(), start: round3(at), end: round3(at), hold: clampGap(sec), gap: true });

/** Gaps next to each other become one (the first keeps its id). */
function mergeGaps(clips: EditClip[]): EditClip[] {
  const out: EditClip[] = [];
  for (const c of clips) {
    const last = out[out.length - 1];
    if (last && isGap(last) && isGap(c)) out[out.length - 1] = { ...last, hold: clampGap((last.hold ?? 0) + (c.hold ?? 0)) };
    else out.push(c);
  }
  return out;
}

/** Lifts the picked clips: each leaves a gap as long as it played. Refused when nothing but gaps would be left. */
export function liftClips(doc: EditDoc, ids: ReadonlyArray<string>): ClipResult {
  const want = new Set(ids);
  const hits = doc.clips.filter((c) => want.has(c.id) && !isGap(c));
  if (!hits.length) return { ok: false, message: ids.length ? 'That is already a gap. Delete it to close it up.' : 'Select a clip to lift.' };
  if (!doc.clips.some((c) => !want.has(c.id) && !isGap(c))) return { ok: false, message: 'Keep at least one part of the take. Leave one clip out of the selection.' };
  const made: string[] = [];
  const clips = mergeGaps(doc.clips.map((c) => {
    if (!want.has(c.id) || isGap(c)) return c;
    const g = gapClip(c.start, clipLength(c));
    made.push(g.id);
    return g;
  }));
  const kept = new Set(clips.map((c) => c.id));
  return { ok: true, doc: { ...doc, clips }, ids: made.filter((id) => kept.has(id)) };
}

/** Lifts a stretch of EDITED time: it leaves the clips (as a ripple delete would) and a gap as long takes its place. */
export function liftRange(doc: EditDoc, from: number, to: number): ClipResult {
  const a = Math.max(0, Math.min(from, to));
  const b = Math.max(from, to);
  const cut = deleteRange(doc, a, b);
  if (!cut || !cut.clips.some((c) => !isGap(c))) return { ok: false, message: 'Keep at least one part of the take.' };
  const index = spans(cut).findIndex((s) => s.from >= a - EPS);
  const g = gapClip(locate(doc, a)?.source ?? 0, round3(b - a));
  const clips = [...cut.clips];
  clips.splice(index < 0 ? clips.length : index, 0, g);
  const merged = mergeGaps(clips);
  return { ok: true, doc: { ...cut, clips: merged }, ids: merged.some((c) => c.id === g.id) ? [g.id] : [] };
}

/** Every gap with where it sits (EDITED seconds), for the timeline. */
export function gapsOf(doc: EditDoc): Array<{ id: string; from: number; to: number }> {
  return spans(doc).filter((s) => isGap(s.clip)).map((s) => ({ id: s.clip.id, from: s.from, to: s.to }));
}
