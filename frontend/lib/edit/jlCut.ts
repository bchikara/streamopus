/**
 * One-click J and L cuts on a cut between two clips, built on detached clip sound (lib/edit/clipAudio.ts).
 *
 * A J-cut lets the next clip's sound start before its picture (you hear the answer while the question is still on
 * screen); an L-cut lets the previous clip's sound run on under the next picture. Premiere, Final Cut and DaVinci
 * make one by unlinking the sound and rolling its edit point; Descript and CapCut users ask for it as one action.
 * Here both clips' sounds become rows of their own (as Detach does) and only the sound edit point moves:
 * - J by `sec`: the next clip's row starts `sec` earlier, in the edit and in its take (it reads the footage said
 *   just before the clip's start); the previous clip's row ends `sec` earlier so the two voices never overlap.
 * - L by `sec`: the previous clip's row runs `sec` past its clip's end, the next clip's row starts `sec` later.
 * Pictures do not move. The amount is read back from the rows (`jlOf`), so dragging it again or switching J to L
 * is the same call; 0 puts both rows back on their clips (reattached). The rows keep their place with their
 * moment of the take (`anchor`), so later cuts earlier in the edit move them with the picture. The export plays the
 * rows as it plays any detached sound (backend services/export/planClipAudio.ts detachedLayers).
 * Checked by lib/edit/__checks__/jl-cut.check.mjs.
 */

import { MIN_CLIP_SEC, rangeAt, round3, spans, spoken, type EditDoc, type EditSound, type Span } from './doc';
import { detachable, detachedRowOf, detachSound, reattachSound } from './clipAudio';
import { MAX_SOUNDS, soundEnd } from './sounds';

export type JlKind = 'j' | 'l';
export interface JlState { kind: JlKind | null; sec: number }
/** The longest J or L cut offered (editors use a few frames to a couple of seconds). */
export const MAX_JL_SEC = 5;
const EPS = 0.0005;
const FRAME = 1 / 30;

/** The two clips around the cut into `clipId`. */
function sidesOf(doc: EditDoc, clipId: string): { a: Span; b: Span } | null {
  const all = spans(doc);
  const k = all.findIndex((s) => s.clip.id === clipId);
  return k > 0 ? { a: all[k - 1], b: all[k] } : null;
}

/** Why this cut cannot take a J or L cut, in one plain line; null when it can. */
export function jlBlocked(doc: EditDoc, clipId: string): string | null {
  const s = sidesOf(doc, clipId);
  if (!s) return 'This cut has no clip before it.';
  if (!detachable(s.a.clip) || !detachable(s.b.clip)) return 'J and L cuts need both clips playing forwards at normal speed (not a freeze frame, a gap or a retimed clip).';
  for (const c of [s.a.clip, s.b.clip]) if (c.audio?.detached && !detachedRowOf(doc, c.id)) return 'A clip here shares its sound row with another piece. Reattach that sound first.';
  const needed = [s.a.clip, s.b.clip].filter((c) => !c.audio?.detached).length;
  if (doc.sounds.length + needed > MAX_SOUNDS) return `An edit can hold up to ${MAX_SOUNDS} sounds. Delete one first.`;
  return null;
}

/** The furthest a J or L cut may go here: footage there is in the take, and each row keeps some of its own sound. */
export function jlLimit(doc: EditDoc, clipId: string, kind: JlKind, duration: number): number {
  const s = sidesOf(doc, clipId);
  if (!s) return 0;
  const { a, b } = s;
  const room = kind === 'j'
    ? Math.min(b.clip.start - rangeAt(doc, duration, b.clip.start).at, a.to - a.from - MIN_CLIP_SEC)
    : Math.min(rangeAt(doc, duration, a.clip.start).end - a.clip.end, b.to - b.from - MIN_CLIP_SEC);
  return Math.max(0, Math.floor(Math.min(MAX_JL_SEC, room) / FRAME + 1e-6) * FRAME);
}

/** The J or L cut at the cut into `clipId`, read from the two rows (none when the sound cuts with the picture). */
export function jlOf(doc: EditDoc, clipId: string): JlState {
  const s = sidesOf(doc, clipId);
  if (!s) return { kind: null, sec: 0 };
  const rowB = detachedRowOf(doc, s.b.clip.id);
  const rowA = detachedRowOf(doc, s.a.clip.id);
  if (rowB && rowB.at < s.b.from - EPS) return { kind: 'j', sec: round3(s.b.from - rowB.at) };
  if (rowA && soundEnd(rowA) > s.a.to + EPS) return { kind: 'l', sec: round3(soundEnd(rowA) - s.a.to) };
  return { kind: null, sec: 0 };
}

/** A row's fades kept inside it. */
function fitted(r: EditSound): EditSound {
  const len = r.end - r.start;
  const fadeIn = Math.min(r.fadeIn ?? 0, len);
  const fadeOut = Math.min(r.fadeOut ?? 0, len - fadeIn);
  const { fadeIn: _i, fadeOut: _o, ...rest } = r;
  return { ...rest, ...(fadeIn > 0 ? { fadeIn: round3(fadeIn) } : {}), ...(fadeOut > 0 ? { fadeOut: round3(fadeOut) } : {}) };
}

/** Both clips' sounds as rows (detaching what is not yet), or null when one cannot be. */
function withRows(doc: EditDoc, a: string, b: string): EditDoc | null {
  let next = doc;
  for (const id of [a, b]) {
    if (detachedRowOf(next, id)) continue;
    const made = detachSound(next, id);
    if (!made) return null;
    next = made.doc;
  }
  return next;
}

/** A row that plays exactly with its clip again goes back on the clip. */
function settle(doc: EditDoc, side: Span): EditDoc {
  const row = detachedRowOf(doc, side.clip.id);
  const aligned = row && Math.abs(row.start - side.clip.start) < EPS && Math.abs(row.end - side.clip.end) < EPS && Math.abs(row.at - side.from) < EPS;
  return aligned ? reattachSound(doc, row.id) ?? doc : doc;
}

export type JlResult = { ok: true; doc: EditDoc; label: string } | { ok: false; message: string };

/** Makes the cut into `clipId` a J or L cut of `sec` seconds (held to `jlLimit`); 0 makes it a plain cut again. */
export function setJl(doc: EditDoc, clipId: string, kind: JlKind, sec: number, duration: number): JlResult {
  const blocked = jlBlocked(doc, clipId);
  if (blocked) return { ok: false, message: blocked };
  const { a, b } = sidesOf(doc, clipId) as { a: Span; b: Span };
  const amount = round3(Math.min(jlLimit(doc, clipId, kind, duration), Math.max(0, sec)));
  if (amount < EPS) return clearJl(doc, clipId);
  const rows = withRows(doc, a.clip.id, b.clip.id);
  if (!rows) return { ok: false, message: 'The sound of these clips could not be made into rows.' };
  const dA = kind === 'l' ? amount : -amount;
  const dB = kind === 'j' ? -amount : amount;
  const rowA = detachedRowOf(rows, a.clip.id) as EditSound;
  const rowB = detachedRowOf(rows, b.clip.id) as EditSound;
  const nextA = fitted({ ...rowA, end: round3(a.clip.end + dA) });
  // The row is kept with the moment of the take shown where it now starts: in the previous clip for a J-cut.
  const nextB = fitted({ ...rowB, start: round3(b.clip.start + dB), at: round3(b.from + dB), anchor: round3(dB < 0 ? a.clip.end + dB : b.clip.start + dB) });
  const sounds = rows.sounds.map((s) => (s.id === rowA.id ? nextA : s.id === rowB.id ? nextB : s));
  return { ok: true, doc: { ...rows, sounds }, label: `${kind === 'j' ? 'J' : 'L'}-cut, ${spoken(amount)}` };
}

/** The cut into `clipId` back to a plain cut: both rows end and start with their pictures and go back on their clips. */
export function clearJl(doc: EditDoc, clipId: string): JlResult {
  const s = sidesOf(doc, clipId);
  if (!s) return { ok: false, message: 'This cut is gone.' };
  const rowA = detachedRowOf(doc, s.a.clip.id);
  const rowB = detachedRowOf(doc, s.b.clip.id);
  if (!rowA && !rowB) return { ok: false, message: 'The sound already cuts with the picture here.' };
  const sounds = doc.sounds.map((r) => {
    if (rowA && r.id === rowA.id) return fitted({ ...r, end: s.a.clip.end });
    if (rowB && r.id === rowB.id) return fitted({ ...r, start: s.b.clip.start, at: s.b.from, anchor: s.b.clip.start });
    return r;
  });
  const next = settle(settle({ ...doc, sounds }, s.a), s.b);
  return { ok: true, doc: next, label: 'Sound cuts with the picture' };
}
