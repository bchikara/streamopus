import { rangeAt, SOURCE_STRIDE, sourceToEdited, spans, ownsTake, type EditDoc } from '../edit/doc';
import { offsetAt } from '../edit/clipTime';
import type { ReviewComment, ShownThread } from './types';

/**
 * Where review comments sit on the clock being played. Comments on an edit are
 * anchored to SOURCE seconds (backend utils/reviewAnchor.ts, the same rule as
 * markers and overlays), so the editor places them through the document as it
 * is now: a cut earlier in the edit moves them with their words; a cut over
 * their moment shows them as "on a removed part" (kept, listed, no pin); an
 * added source taken out of the edit shows them as "on removed media".
 * Checked by lib/review/__checks__/comment-anchors.check.mjs.
 */

const EPS = 0.0005;
const round3 = (n: number) => Math.round(n * 1000) / 1000;

export type Place = Pick<ShownThread, 'time' | 'end' | 'state'>;

/** True when the anchor's media is still in the edit (the take itself always is). */
export function mediaInEdit(doc: Pick<EditDoc, 'clips' | 'sources'>, duration: number, source: number): boolean {
  if (source < SOURCE_STRIDE - EPS) return true;
  const r = rangeAt(doc, duration, source);
  return r.id !== null && source <= r.end + EPS;
}

/** A SOURCE moment (to `end`) placed in the edit's EDITED time. A partly cut range keeps what is left. */
export function placeInEdit(doc: EditDoc, duration: number, at: number, end?: number | null): Place {
  if (!mediaInEdit(doc, duration, at)) return { time: null, end: null, state: 'media-removed' };
  const start = sourceToEdited(doc, at);
  if (end === undefined || end === null || end <= at) return start === null ? { time: null, end: null, state: 'cut' } : { time: start, end: null, state: 'placed' };
  const seen = spans(doc).filter((s) => ownsTake(s.clip) && s.clip.end > at + EPS && s.clip.start < end - EPS);
  if (seen.length === 0) return { time: null, end: null, state: 'cut' };
  const first = seen[0];
  const last = seen[seen.length - 1];
  const from = start ?? round3(first.from + (offsetAt(first.clip, Math.max(at, first.clip.start)) ?? 0));
  const to = sourceToEdited(doc, end) ?? round3(last.from + (offsetAt(last.clip, Math.min(end, last.clip.end)) ?? 0));
  return { time: from, end: Math.max(from, to), state: 'placed' };
}

/** A take's own clock: comments are where they were written. */
export const placeInTake = (c: Pick<ReviewComment, 'at' | 'end'>): Place => ({ time: c.at, end: c.end, state: 'placed' });

/** The server's placement on an export's file (review page). */
export function placeFromServer(c: ReviewComment): Place {
  if (!c.place) return placeInTake(c);
  if (c.place.state !== 'placed') return { time: null, end: null, state: c.place.state };
  return { time: c.place.at, end: c.place.end ?? null, state: 'placed' };
}

/**
 * Threads in the order they play: placed ones by time, then the ones on removed parts.
 * `place` maps a first comment onto the clock being played.
 */
export function threadsOf(comments: ReadonlyArray<ReviewComment>, place: (c: ReviewComment) => Place): ShownThread[] {
  const replies = new Map<string, ReviewComment[]>();
  for (const c of comments) if (c.parentId) replies.set(c.parentId, [...(replies.get(c.parentId) ?? []), c]);
  const threads = comments.filter((c) => !c.parentId).map((root) => ({ root, replies: replies.get(root.id) ?? [], ...place(root) }));
  return threads.sort((a, b) => {
    if (a.time === null || b.time === null) return a.time === null && b.time === null ? a.root.createdAt.localeCompare(b.root.createdAt) : a.time === null ? 1 : -1;
    return a.time - b.time || a.root.createdAt.localeCompare(b.root.createdAt);
  });
}

/** The words for a thread that is not in what is played. */
export const REMOVED_LABEL: Record<'cut' | 'media-removed', string> = { cut: 'On a removed part', 'media-removed': 'On removed media' };
