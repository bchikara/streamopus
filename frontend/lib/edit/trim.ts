/**
 * Advanced trims: roll a cut, slip a clip, slide a clip, trim to the playhead and nudge a cut by a frame.
 * Pure. Checked by lib/edit/__checks__/trim.check.mjs.
 *
 * Research (docs/editor/EDITOR_GAPS_RESEARCH.md item edit-advanced-trim; Premiere's Ripple, Rolling, Slip and Slide
 * tools and Q / W / E; Final Cut's Trim tool, precision editor, Option-[ / Option-] and comma / period; DaVinci's trim
 * edit mode and Shift-[ / Shift-]; iMovie's precision editor):
 * - A ripple trim moves one edge of one clip; everything after moves with it (the plain edge drag, doc.ts trimClip).
 * - A roll moves the cut between two clips: one gets longer by what the other loses, so the edit keeps its length.
 * - A slip changes which part of its source a clip shows; the clip stays where it is and as long as it is.
 * - A slide moves a clip along between its neighbours: the one before grows, the one after shrinks (or the reverse).
 * - Non-ripple in a gapless timeline. Premiere's non-ripple trim leaves a gap; Cue's timeline is magnetic (Final Cut's
 *   primary storyline, CapCut's main track): nothing may be left as black. So "keep the length" means a neighbour
 *   fills what the clip gives up, which is a roll. Trim start to playhead without ripple rolls the cut before the
 *   clip to the playhead (Premiere's Extend Edit), and needs a clip before it.
 *
 * Every move is in EDITED seconds of the timeline and keeps each rule doc.ts trims keep: a clip stays inside its own
 * source, at least MIN_CLIP_SEC long, and never shows a moment another clip already shows (each moment of a take plays
 * once). A clip at another speed moves its source edge `speed` times as far (doc.ts sourceEdge), a reversed clip moves
 * its other source edge, a freeze frame changes how long it holds. A move that would break a rule goes as far as it
 * can. Clip ids stay, so transitions (keyed by the clip after the cut), fades and sound settings stay where they were;
 * overlays, layouts, zooms and captions sit on SOURCE time and stay with their moment of the take, and anchored sounds
 * are placed again by sounds.ts reanchor like after every change.
 */

import { isFreeze, MAX_FREEZE_SEC, MIN_FREEZE_SEC } from './clipTime';
import { clipLength, isGap, locate, MAX_GAP_SEC, MIN_CLIP_SEC, ownsTake, rangeAt, round3, sourceEdge, spans, type ClipEdge, type EditClip, type EditDoc } from './doc';

const EPS = 0.0005;
const STEPS = 40;

/** Where a clip's timeline edge ends up after moving `d` EDITED seconds (positive: later). No rules applied. */
export function movedEdge(clip: EditClip, side: ClipEdge, d: number): EditClip {
  if (isFreeze(clip)) return { ...clip, hold: round3((clip.hold ?? 0) + (side === 'end' ? d : -d)) };
  const src = sourceEdge(clip, side);
  return { ...clip, [src.edge]: round3(clip[src.edge] + src.k * d) };
}

const overlap = (a: EditClip, b: EditClip) => Math.min(a.end, b.end) - Math.max(a.start, b.start);

/**
 * True when the clips `changed` in `next` keep every rule: long enough, inside their own source (the one their
 * start was in, in `base`), and showing no moment another clip shows, nor passing over one on the way (pairs that
 * already overlapped are left alone). Each rule only gets stricter the further a move goes, so the furthest allowed
 * move can be found by halving.
 */
export function keepsRules(next: EditDoc, base: EditDoc, changed: ReadonlyArray<string>, duration: number): boolean {
  for (const id of changed) {
    const c = next.clips.find((x) => x.id === id);
    const o = base.clips.find((x) => x.id === id);
    if (!c || !o) return false;
    const own = rangeAt(base, duration, o.start);
    if (c.start < own.at - EPS || c.end > own.end + EPS) return false;
    if (isFreeze(c)) {
      const [lo, hi] = isGap(c) ? [MIN_CLIP_SEC, MAX_GAP_SEC] : [MIN_FREEZE_SEC, MAX_FREEZE_SEC];
      if ((c.hold ?? 0) < lo - EPS || (c.hold ?? 0) > hi + EPS) return false;
      continue;
    }
    if (c.end - c.start < MIN_CLIP_SEC - EPS) return false;
    // A repeat plays a stretch kept elsewhere again, so it may show any part of its source.
    if (c.repeat) continue;
    // Against a clip that stays put, everything the edge passed over counts: a slip may not jump over another clip.
    const swept = { ...c, start: Math.min(c.start, o.start), end: Math.max(c.end, o.end) };
    for (const x of next.clips) {
      if (x.id === c.id || !ownsTake(x) || overlap(changed.includes(x.id) ? c : swept, x) <= EPS) continue;
      const before = base.clips.find((y) => y.id === x.id);
      if (!before || overlap(o, before) <= EPS) return false;
    }
  }
  return true;
}

/** The furthest `t` between 0 and `want` (same sign) for which `ok(t)` holds, to the millisecond; 0 when none. */
function furthest(want: number, ok: (t: number) => boolean): number {
  if (Math.abs(want) < EPS) return 0;
  if (ok(want)) return want;
  let lo = 0;
  let hi = want;
  for (let i = 0; i < STEPS; i++) {
    const mid = (lo + hi) / 2;
    if (ok(mid)) lo = mid; else hi = mid;
  }
  const r = Math.trunc(lo * 1000) / 1000;
  return ok(r) ? r : 0;
}

/** The result of a trim: the new document and how far it really moved (EDITED seconds; SOURCE seconds for a slip). */
export interface Trimmed { doc: EditDoc; moved: number }
type Build = (d: number) => EditDoc;

function solve(base: EditDoc, want: number, build: Build, changed: string[], duration: number): Trimmed | null {
  const moved = furthest(want, (d) => keepsRules(build(d), base, changed, duration));
  if (Math.abs(moved) < EPS) return null;
  return { doc: build(moved), moved: round3(moved) };
}

/** How far a move can go each way: `min` (<= 0) and `max` (>= 0), held to `reach` each way. */
function limitsOf(base: EditDoc, build: Build, changed: string[], duration: number, reach: number): { min: number; max: number } {
  const ok = (d: number) => keepsRules(build(d), base, changed, duration);
  return { min: round3(furthest(-reach, ok)), max: round3(furthest(reach, ok)) };
}

const replaced = (doc: EditDoc, swap: Record<string, EditClip>): EditDoc => ({ ...doc, clips: doc.clips.map((c) => swap[c.id] ?? c) });

/** The doc with the cut before clip `index` moved `d` EDITED seconds (no rules). */
function rolled(doc: EditDoc, index: number, d: number): EditDoc {
  const a = doc.clips[index - 1];
  const b = doc.clips[index];
  return replaced(doc, { [a.id]: movedEdge(a, 'end', d), [b.id]: movedEdge(b, 'start', d) });
}

const reachOf = (doc: EditDoc) => Math.max(1, spans(doc).reduce((m, s) => Math.max(m, s.to), 0));

/**
 * Rolls the cut before clip `index` by `d` EDITED seconds (later when positive): the clip before it grows by what the
 * one after it loses. Null when there is no such cut or it cannot move that way at all.
 */
export function rollCut(doc: EditDoc, index: number, d: number, duration: number): Trimmed | null {
  if (index < 1 || index >= doc.clips.length) return null;
  const ids = [doc.clips[index - 1].id, doc.clips[index].id];
  return solve(doc, d, (x) => rolled(doc, index, x), ids, duration);
}

export function rollLimits(doc: EditDoc, index: number, duration: number): { min: number; max: number } | null {
  if (index < 1 || index >= doc.clips.length) return null;
  return limitsOf(doc, (x) => rolled(doc, index, x), [doc.clips[index - 1].id, doc.clips[index].id], duration, reachOf(doc));
}

function slipped(doc: EditDoc, id: string, s: number): EditDoc {
  const c = doc.clips.find((x) => x.id === id);
  return c ? replaced(doc, { [id]: { ...c, start: round3(c.start + s), end: round3(c.end + s) } }) : doc;
}

/**
 * Slips clip `id` by `s` SOURCE seconds (later footage when positive): it shows another part of its source, same
 * place and length in the edit. A freeze frame holds another moment. Null when it cannot move that way.
 */
export function slipClip(doc: EditDoc, id: string, s: number, duration: number): Trimmed | null {
  if (!doc.clips.some((c) => c.id === id)) return null;
  return solve(doc, s, (x) => slipped(doc, id, x), [id], duration);
}

export function slipLimits(doc: EditDoc, id: string, duration: number): { min: number; max: number } | null {
  const c = doc.clips.find((x) => x.id === id);
  if (!c) return null;
  const own = rangeAt(doc, duration, c.start);
  return limitsOf(doc, (x) => slipped(doc, id, x), [id], duration, Math.max(1, own.end - own.at));
}

/**
 * How many SOURCE seconds a slip moves for a drag of `dx` EDITED seconds: dragging right moves the footage right
 * under the clip, so it shows earlier moments (Premiere's and Final Cut's slip). A reversed clip runs the other way.
 */
export const slipFromDrag = (clip: EditClip, dx: number): number => -sourceEdge(clip, 'start').k * dx;

function slid(doc: EditDoc, index: number, d: number): EditDoc {
  const a = doc.clips[index - 1];
  const c = doc.clips[index + 1];
  return replaced(doc, { [a.id]: movedEdge(a, 'end', d), [c.id]: movedEdge(c, 'start', d) });
}

/**
 * Slides clip `id` by `d` EDITED seconds (later when positive) between its neighbours: the clip before it grows by
 * that, the clip after it shrinks by that; the clip itself shows the same footage. Needs a clip on each side.
 */
export function slideClip(doc: EditDoc, id: string, d: number, duration: number): Trimmed | null {
  const i = doc.clips.findIndex((c) => c.id === id);
  if (i < 1 || i >= doc.clips.length - 1) return null;
  return solve(doc, d, (x) => slid(doc, i, x), [doc.clips[i - 1].id, doc.clips[i + 1].id], duration);
}

export function slideLimits(doc: EditDoc, id: string, duration: number): { min: number; max: number } | null {
  const i = doc.clips.findIndex((c) => c.id === id);
  if (i < 1 || i >= doc.clips.length - 1) return null;
  return limitsOf(doc, (x) => slid(doc, i, x), [doc.clips[i - 1].id, doc.clips[i + 1].id], duration, reachOf(doc));
}

/**
 * Ripple trim of one timeline edge of clip `id` by `d` EDITED seconds (positive: that edge moves later); what follows
 * moves with it. The same move as dragging the edge, in edited terms, for the keyboard and the precision trimmer.
 */
export function rippleEdge(doc: EditDoc, id: string, side: ClipEdge, d: number, duration: number): Trimmed | null {
  const c = doc.clips.find((x) => x.id === id);
  if (!c) return null;
  return solve(doc, d, (x) => replaced(doc, { [id]: movedEdge(c, side, x) }), [id], duration);
}

export function rippleLimits(doc: EditDoc, id: string, side: ClipEdge, duration: number): { min: number; max: number } | null {
  const c = doc.clips.find((x) => x.id === id);
  if (!c) return null;
  return limitsOf(doc, (x) => replaced(doc, { [id]: movedEdge(c, side, x) }), [id], duration, Math.max(MAX_FREEZE_SEC, reachOf(doc), rangeAt(doc, duration, c.start).end - rangeAt(doc, duration, c.start).at));
}

export type TrimTo = { ok: true; doc: EditDoc; label: string } | { ok: false; reason: string };

/**
 * Trims the start or end of the clip under the playhead to the playhead (Premiere's Q and W, Final Cut's Option-[ and
 * Option-], DaVinci's Shift-[ and Shift-]). `ripple`: what follows closes up (the length changes); otherwise the
 * neighbour on that side fills what the clip gives up (a roll to the playhead) and the length stays.
 */
export function trimToPlayhead(doc: EditDoc, edited: number, side: ClipEdge, ripple: boolean, duration: number): TrimTo {
  const hit = locate(doc, edited);
  if (!hit) return { ok: false, reason: 'There is no clip to trim.' };
  const d = side === 'start' ? edited - hit.from : edited - hit.to;
  if (Math.abs(d) < MIN_CLIP_SEC / 2) return { ok: false, reason: `The playhead is on the clip's ${side}. Move it inside the clip first.` };
  if (ripple) {
    const r = rippleEdge(doc, hit.clip.id, side, d, duration);
    return r && Math.abs(r.moved - d) < 0.002 ? { ok: true, doc: r.doc, label: `Trimmed ${side} to playhead` } : { ok: false, reason: 'The clip would be too short.' };
  }
  const index = side === 'start' ? hit.index : hit.index + 1;
  if (index < 1 || index >= doc.clips.length) return { ok: false, reason: `No clip ${side === 'start' ? 'before' : 'after'} it to fill the space. Use the ripple trim instead.` };
  const r = rollCut(doc, index, d, duration);
  if (!r) return { ok: false, reason: 'The clip next to it has no more footage there.' };
  const short = Math.abs(r.moved - d) >= 0.002;
  return { ok: true, doc: r.doc, label: short ? 'Rolled the cut as far as the footage goes' : `Rolled the ${side} to playhead` };
}

/** The cut nearest an edited time, as the index of the clip after it; -1 when the edit has one clip. */
export function cutNear(doc: EditDoc, edited: number): number {
  const all = spans(doc);
  let best = -1;
  for (let i = 1; i < all.length; i++) if (best < 0 || Math.abs(all[i].from - edited) < Math.abs(all[best].from - edited)) best = i;
  return best;
}

/** Rolls the cut nearest the playhead to the playhead (Premiere's Extend Edit, E). */
export function extendToPlayhead(doc: EditDoc, edited: number, duration: number): TrimTo {
  const i = cutNear(doc, edited);
  if (i < 0) return { ok: false, reason: 'There is no cut to move. Split the clip first.' };
  const d = edited - spans(doc)[i].from;
  if (Math.abs(d) < EPS) return { ok: false, reason: 'The cut is already at the playhead.' };
  const r = rollCut(doc, i, d, duration);
  return r ? { ok: true, doc: r.doc, label: 'Rolled a cut to the playhead' } : { ok: false, reason: 'Neither clip has footage to give there.' };
}

/** Where every clip edge is in edited time after a change, for checks: `[from, to]` per clip id. */
export function edgesOf(doc: EditDoc): Record<string, [number, number]> {
  return Object.fromEntries(spans(doc).map((s) => [s.clip.id, [round3(s.from), round3(s.to)]]));
}

/** The length in EDITED seconds of clip `id` (0 when it is gone). */
export const lengthOf = (doc: EditDoc, id: string): number => {
  const c = doc.clips.find((x) => x.id === id);
  return c ? round3(clipLength(c)) : 0;
};
