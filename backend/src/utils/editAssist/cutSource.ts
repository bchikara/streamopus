import { isFreeze, isReversed } from '../clipTime';
import { keysWithin } from '../clipGain';
import type { ClipAudio, EditClip, EditDoc } from '../editSchema';

/**
 * Applying "Ask the editor" cut proposals on the server (Ask Cue's
 * edit_apply_proposals, services/editAssist/apply.ts). The same rule as the
 * editor's own cut (frontend lib/edit/text.ts cutSource, lib/edit/assist.ts
 * applyCuts): a stretch of SOURCE time leaves every clip that keeps it,
 * whatever order the clips play in; a repeat or freeze frame is left alone;
 * pieces keep speed and direction, the fade in stays on the piece that keeps
 * the start and the fade out on the one that keeps the end, and volume points
 * stay on their own stretch. Pieces too short to keep go with the cut.
 * Pure; pinned against the frontend's behaviour by
 * utils/editAssist/__checks__/cut-source.check.ts.
 */

export const MIN_CLIP_SEC = 0.05;
const EPS = 0.0005;

export const round3 = (n: number): number => Math.round(n * 1000) / 1000;
const ownsTake = (c: EditClip): boolean => !isFreeze(c) && c.repeat !== true;
const keepable = (c: EditClip): boolean => round3(c.end - c.start) >= MIN_CLIP_SEC;

let counter = 0;
/** Short ids the editor accepts (letters and digits, up to 40), as the editor makes them. */
export const newClipId = (): string => `a${Date.now().toString(36)}${(counter++).toString(36)}`;

function pieceAudio(a: ClipAudio | undefined, keepsStart: boolean, keepsEnd: boolean): ClipAudio | undefined {
  if (!a) return undefined;
  const out: ClipAudio = { ...a };
  if (!keepsStart) delete out.fadeIn;
  if (!keepsEnd) delete out.fadeOut;
  return Object.keys(out).length ? out : undefined;
}

/** A piece of a clip with the sound settings that piece keeps (frontend lib/edit/doc.ts withPieceAudio). */
function withPieceAudio(piece: EditClip, a: ClipAudio | undefined, keepsStart: boolean, keepsEnd: boolean): EditClip {
  const { audio: _whole, ...rest } = piece;
  const kept = pieceAudio(a, keepsStart, keepsEnd);
  if (kept?.keys) {
    const keys = keysWithin(kept.keys, piece.start, piece.end);
    const { keys: _all, ...other } = kept;
    const audio = keys ? { ...other, keys } : other;
    return Object.keys(audio).length ? { ...rest, audio } : rest;
  }
  return kept ? { ...rest, audio: kept } : rest;
}

/** The document with SOURCE time `start..end` removed from every clip that keeps it. Null when nothing changes or nothing would be left. */
export function cutSource(doc: EditDoc, start: number, end: number): EditDoc | null {
  if (end - start <= EPS) return null;
  const out: EditClip[] = [];
  let changed = false;
  for (const c of doc.clips) {
    if (!ownsTake(c) || c.end <= start + EPS || c.start >= end - EPS) { out.push(c); continue; }
    changed = true;
    const rev = isReversed(c);
    const hasHead = start > c.start + EPS && keepable({ ...c, end: round3(start) });
    const head = withPieceAudio({ ...c, end: round3(start) }, c.audio, !rev, rev);
    const tail = withPieceAudio({ ...c, id: hasHead ? newClipId() : c.id, start: round3(end) }, c.audio, rev || !hasHead, !rev || !hasHead);
    const keepTail = end < c.end - EPS && keepable(tail);
    const pieces = [...(hasHead ? [head] : []), ...(keepTail ? [tail] : [])];
    if (rev) pieces.reverse();
    out.push(...pieces);
  }
  return changed && out.length > 0 ? { ...doc, clips: out } : null;
}

const lengthOf = (doc: EditDoc): number => doc.clips.reduce((sum, c) => sum + (isFreeze(c) ? Math.max(0, c.hold ?? 0) : Math.max(0, c.end - c.start) / (typeof c.speed === 'number' && c.speed > 0 ? c.speed : 1)), 0);

export interface CutProposal { id: string; ranges: ReadonlyArray<{ start: number; end: number }> }

/** Every chosen cut applied, later ranges first (frontend applyCuts). `applied`: the proposals that changed something. Null when none did. */
export function applyCuts(doc: EditDoc, chosen: ReadonlyArray<CutProposal>): { doc: EditDoc; seconds: number; applied: string[] } | null {
  let next = doc;
  const applied: string[] = [];
  for (const p of chosen) {
    let changed = false;
    for (const r of [...p.ranges].sort((a, b) => b.start - a.start)) {
      const made = cutSource(next, r.start, r.end);
      if (made) { next = made; changed = true; }
    }
    if (changed) applied.push(p.id);
  }
  if (!applied.length) return null;
  return { doc: next, seconds: round3(lengthOf(doc) - lengthOf(next)), applied };
}
