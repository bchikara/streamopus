/**
 * Speed, reverse and freeze frames as edits of the document (the timing rules are lib/edit/clipTime.ts).
 * Pure; each returns a new document, or null when nothing would change. Checked by
 * lib/edit/__checks__/speed.check.mjs.
 *
 * What applies to what (iMovie and Premiere work on the selected clips; CapCut and iMovie's speed slider
 * on a part of a clip split it first): a whole clip, several clips, or a range of the timeline, which is
 * split at its two ends so only what is inside changes. A freeze frame is put at the playhead, holding
 * the picture shown there; the clip under it is split around it, so what follows plays on after the hold
 * (iMovie's Add Freeze Frame).
 */

import { locate, MIN_CLIP_SEC, newClipId, round3, spans, splitAt, totalLength, type EditClip, type EditDoc } from './doc';
import { clampFreeze, clampSpeed, FREEZE_DEFAULT_SEC, isFreeze, isReversed, speedOf } from './clipTime';

const EPS = 0.0005;

/** What a change applies to: clips by id, or a stretch of EDITED time. */
export type Target = { kind: 'clips'; ids: string[] } | { kind: 'range'; from: number; to: number };

/** The document with a range's two ends split, and the ids of the clips inside it. */
function isolate(doc: EditDoc, target: Target): { doc: EditDoc; ids: string[] } {
  if (target.kind === 'clips') return { doc, ids: target.ids.filter((id) => doc.clips.some((c) => c.id === id)) };
  const a = Math.max(0, Math.min(target.from, target.to));
  const b = Math.min(totalLength(doc), Math.max(target.from, target.to));
  if (b - a < MIN_CLIP_SEC) return { doc, ids: [] };
  let next = splitAt(doc, a) ?? doc;
  next = splitAt(next, b) ?? next;
  const ids = spans(next).filter((s) => s.from >= a - 2 * EPS && s.to <= b + 2 * EPS).map((s) => s.clip.id);
  return { doc: next, ids };
}

function apply(doc: EditDoc, target: Target, change: (c: EditClip) => EditClip): EditDoc | null {
  const { doc: split, ids } = isolate(doc, target);
  if (ids.length === 0) return null;
  const wanted = new Set(ids);
  let changed = false;
  const clips = split.clips.map((c) => {
    if (!wanted.has(c.id)) return c;
    const next = change(c);
    if (next !== c) changed = true;
    return next;
  });
  return changed ? { ...split, clips } : null;
}

/** A clip without the keys that are only kept when used (so a clip set back to normal is stored as before). */
function plain(c: EditClip, speed: number, reverse: boolean): EditClip {
  const { speed: _s, reverse: _r, ...rest } = c;
  return { ...rest, ...(speed !== 1 ? { speed } : {}), ...(reverse ? { reverse: true } : {}) };
}

/** Plays the target at `speed` (held to 0.25-4; 1 is normal). Freeze frames keep their hold. */
export function setSpeed(doc: EditDoc, target: Target, speed: number): EditDoc | null {
  const v = clampSpeed(speed);
  return apply(doc, target, (c) => (isFreeze(c) || speedOf(c) === v ? c : plain(c, v, isReversed(c))));
}

/** Plays the target backwards (picture only) or forwards again. */
export function setReverse(doc: EditDoc, target: Target, on: boolean): EditDoc | null {
  return apply(doc, target, (c) => (isFreeze(c) || isReversed(c) === on ? c : plain(c, speedOf(c), on)));
}

/** Holds the picture at the playhead for `sec` seconds (3 s unless said). Returns the new document and the freeze frame's id. */
export function addFreeze(doc: EditDoc, edited: number, sec = FREEZE_DEFAULT_SEC): { doc: EditDoc; id: string } | null {
  const hit = locate(doc, edited);
  if (!hit) return null;
  const freeze: EditClip = { id: newClipId(), start: round3(hit.source), end: round3(hit.source), hold: clampFreeze(sec) };
  const off = edited - hit.from;
  const len = hit.to - hit.from;
  const split = splitAt(doc, edited);
  // At or beside a clip's edge (no split possible) the freeze goes before or after that clip.
  const index = split ? hit.index + 1 : off < len / 2 ? hit.index : hit.index + 1;
  const base = split ?? doc;
  const clips = [...base.clips];
  clips.splice(index, 0, freeze);
  return { doc: { ...base, clips }, id: freeze.id };
}

/** What the target plays at, for the controls: one speed when every clip in it shares it, else null. Reverse when every moving clip is reversed. */
export function timingOf(doc: EditDoc, target: Target): { speed: number | null; reverse: boolean; freezes: number; clips: number } {
  const all = target.kind === 'clips'
    ? doc.clips.filter((c) => target.ids.includes(c.id))
    : spans(doc).filter((s) => s.to > Math.min(target.from, target.to) + EPS && s.from < Math.max(target.from, target.to) - EPS).map((s) => s.clip);
  const moving = all.filter((c) => !isFreeze(c));
  const speeds = new Set(moving.map(speedOf));
  return { speed: speeds.size === 1 ? [...speeds][0] : null, reverse: moving.length > 0 && moving.every(isReversed), freezes: all.length - moving.length, clips: all.length };
}
