/**
 * Image clips: a picture of the show (backend services/stillRecording.ts) played as a clip of its own.
 * Pure rules on top of doc.ts and sources.ts; checked by lib/edit/__checks__/images.check.mjs.
 *
 * A picture takes a slot of the source axis like any added file (sources.ts withSource), and each clip of it
 * is a freeze frame of the slot's first moment (clipTime.ts `hold`): it lasts as long as it is set to
 * (5 s when added, dragged longer or shorter like any freeze frame), plays no sound, and every source-time
 * rule (cuts, "what was removed", overlays) leaves it alone. Unlike a take, a picture can be added as many
 * times as wanted. How the clip shows the picture (Fit or Fill, Ken Burns) is `clip.image` (keyframes.ts).
 */

import { clipLength, newClipId, round3, spans, totalLength, type EditClip, type EditDoc } from './doc';
import { clampFreeze } from './clipTime';
import { IMAGE_DEFAULT_SEC, KB_END, KB_START, type Ease, type ImageFrame, type ImageLook } from './keyframes';
import { openAt, withSource, type Placed } from './sources';

/** The length of a picture's slot on the source axis (backend STILL_SOURCE_SEC). */
export const IMAGE_SLOT_SEC = 1;

/** The image clip for a picture already among the sources, `sec` long. */
const clipOf = (at: number, sec: number): EditClip => ({ id: newClipId(), start: at, end: at, hold: clampFreeze(sec) });

/** Puts an image clip of a picture at an edited time (inserted, what follows moves on), at the end, or before the clip at `index`. */
export function addImage(doc: EditDoc, id: string, where: { edited: number } | 'end' | { index: number }, sec = IMAGE_DEFAULT_SEC): (Placed & { clipId: string }) | null {
  const made = withSource(doc, id, IMAGE_SLOT_SEC);
  if (!made) return null;
  let open: { doc: EditDoc; index: number; at: number };
  if (where === 'end') open = { doc: made.doc, index: made.doc.clips.length, at: totalLength(made.doc) };
  else if ('index' in where) {
    const all = spans(made.doc);
    open = where.index >= all.length ? { doc: made.doc, index: all.length, at: totalLength(made.doc) } : { doc: made.doc, index: Math.max(0, where.index), at: all[Math.max(0, where.index)].from };
  } else open = openAt(made.doc, where.edited);
  const clip = clipOf(made.ref.at, sec);
  const clips = [...open.doc.clips];
  clips.splice(open.index, 0, clip);
  return { doc: { ...open.doc, clips }, at: open.at, seconds: clipLength(clip), clipId: clip.id };
}

/** The clip `clipId` replaced by an image clip of a picture, as long as the clip was (Clipchamp's and Premiere's Replace). */
export function replaceWithImage(doc: EditDoc, clipId: string, id: string): (Placed & { clipId: string }) | null {
  const index = doc.clips.findIndex((c) => c.id === clipId);
  if (index < 0) return null;
  const made = withSource(doc, id, IMAGE_SLOT_SEC);
  if (!made) return null;
  const old = doc.clips[index];
  if (old.start === made.ref.at && old.end === made.ref.at) return null;
  const clip = { ...clipOf(made.ref.at, clipLength(old)), id: old.id };
  const clips = [...made.doc.clips];
  clips.splice(index, 1, clip);
  return { doc: { ...made.doc, clips }, at: spans(doc)[index].from, seconds: clipLength(clip), clipId: clip.id };
}

/** Changes one image clip's look; `null` fields are removed. Null when the clip is gone or nothing changes. */
export function setImageLook(doc: EditDoc, clipId: string, patch: { [K in keyof ImageLook]?: ImageLook[K] | null }): EditDoc | null {
  const at = doc.clips.findIndex((c) => c.id === clipId);
  if (at < 0) return null;
  const old = doc.clips[at];
  const look: ImageLook = { ...old.image };
  for (const [k, v] of Object.entries(patch) as Array<[keyof ImageLook, ImageLook[keyof ImageLook] | null | undefined]>) {
    if (v === null || v === undefined || v === false) delete look[k];
    else (look as Record<string, unknown>)[k] = v;
  }
  // A split piece's stretch of the motion means nothing once the motion is set again.
  if ('from' in patch || 'to' in patch) delete look.part;
  if (!look.to) { delete look.ease; delete look.part; }
  const { image: _old, ...rest } = old;
  const next: EditClip = Object.keys(look).length ? { ...rest, image: look } : rest;
  if (JSON.stringify(next) === JSON.stringify(old)) return null;
  return { ...doc, clips: doc.clips.map((c, i) => (i === at ? next : c)) };
}

/** Ken Burns on (the gentle default, or the framing already set as the start) or off (the start framing stays as a fixed crop). */
export function setKenBurns(doc: EditDoc, clipId: string, on: boolean): EditDoc | null {
  const clip = doc.clips.find((c) => c.id === clipId);
  if (!clip) return null;
  if (!on) return setImageLook(doc, clipId, { to: null, ease: null });
  const from: ImageFrame = clip.image?.from ?? KB_START;
  const to: ImageFrame = { ...from, z: round3(Math.min(5, from.z * (KB_END.z / KB_START.z))) };
  return setImageLook(doc, clipId, { from, to });
}

export const setImageEase = (doc: EditDoc, clipId: string, ease: Ease) => setImageLook(doc, clipId, { ease: ease === 'linear' ? null : ease });
