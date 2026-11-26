/**
 * Live meeting transcript, the pure parts (services/meetingLive.ts runs them).
 *
 * Each person's browser sends short overlapping windows of their own mic
 * (8 s long, a new one every 6 s, so neighbours share 2 s). Whisper is least
 * sure about words cut at a window's edge, so a word is taken from the window
 * where it sits further from the edge: the cut is the middle of the overlap.
 * Words in the last stretch of a window wait ("pending") until the next window
 * says whether they were heard again; a gap with no next window, the end of
 * the meeting, or a quiet speaker (timer) commits them as they are. Whisper's
 * timings jitter by a few hundred ms, so up to four words repeated across the
 * cut with overlapping times are dropped once more by text.
 */

export interface MeetWord { start: number; end: number; text: string }
/** One window from a browser: its place in meeting time (ms) and Whisper's words (seconds from the window start). */
export interface MeetChunk { startMs: number; durationMs: number; words: ReadonlyArray<{ start: number; end: number; text: string }> }
export interface StitchState {
  /** End of the last window seen (ms); 0 before the first. */
  lastEndMs: number;
  /** Words of the last window waiting for the next one. */
  pending: MeetWord[];
  /** The last few committed words, to catch a repeat across the cut. */
  tail: MeetWord[];
  /** Everything up to here is committed (ms). */
  committedTo: number;
}

export const EMPTY_STITCH: StitchState = { lastEndMs: 0, pending: [], tail: [], committedTo: 0 };
/** Words whose middle is this close to a window's end wait for the next window. */
export const EDGE_MS = 1500;
const TAIL_WORDS = 4;

const mid = (w: MeetWord) => (w.start + w.end) / 2;
export const normWord = (t: string) => t.toLowerCase().replace(/[^\p{L}\p{N}']/gu, '');

function absolute(chunk: MeetChunk): MeetWord[] {
  return chunk.words
    .map((w) => ({ start: Math.round(chunk.startMs + w.start * 1000), end: Math.round(chunk.startMs + w.end * 1000), text: String(w.text).trim() }))
    .filter((w) => w.text.length > 0);
}

/** How many leading words of `fresh` repeat the end of `tail` at the same moment (0 when none). */
export function repeatedAtCut(tail: ReadonlyArray<MeetWord>, fresh: ReadonlyArray<MeetWord>): number {
  const most = Math.min(TAIL_WORDS, tail.length, fresh.length);
  for (let k = most; k >= 1; k--) {
    const from = tail.length - k;
    let same = true;
    for (let i = 0; i < k && same; i++) same = normWord(tail[from + i].text) === normWord(fresh[i].text);
    // A real repeat ("very very") starts after the earlier word ended; a double hearing overlaps it.
    if (same && fresh[0].start < tail[from].end) return k;
  }
  return 0;
}

function withTail(tail: MeetWord[], words: MeetWord[]): MeetWord[] {
  return [...tail, ...words].slice(-TAIL_WORDS);
}

/** Commit whatever waits (a gap, the end, a quiet speaker). */
export function flushStitch(state: StitchState): { commit: MeetWord[]; state: StitchState } {
  if (!state.pending.length) return { commit: [], state };
  const commit = state.pending;
  return { commit, state: { ...state, pending: [], tail: withTail(state.tail, commit), committedTo: Math.max(state.committedTo, state.lastEndMs) } };
}

/** Adds one window. `final` (the speaker stopped) commits its last words too. */
export function stitchChunk(state: StitchState, chunk: MeetChunk, final = false): { commit: MeetWord[]; state: StitchState } {
  const words = absolute(chunk);
  const chunkEnd = chunk.startMs + chunk.durationMs;
  const overlaps = state.lastEndMs > 0 && chunk.startMs < state.lastEndMs;
  let committed: MeetWord[] = [];
  let tail = state.tail;
  let from = state.committedTo;
  if (overlaps) {
    const cut = (chunk.startMs + state.lastEndMs) / 2;
    committed = state.pending.filter((w) => mid(w) < cut && mid(w) >= state.committedTo);
    from = Math.max(cut, state.committedTo);
  } else {
    committed = state.pending;
  }
  tail = withTail(tail, committed);
  let fresh = words.filter((w) => mid(w) >= from);
  fresh = fresh.slice(repeatedAtCut(tail, fresh));
  const holdFrom = final ? Infinity : chunkEnd - EDGE_MS;
  const now = fresh.filter((w) => mid(w) < holdFrom);
  const pending = fresh.filter((w) => mid(w) >= holdFrom);
  const commit = [...committed, ...now];
  const lastCommitted = now.length ? mid(now[now.length - 1]) : committed.length ? mid(committed[committed.length - 1]) : state.committedTo;
  return {
    commit,
    state: { lastEndMs: chunkEnd, pending, tail: withTail(tail, now), committedTo: Math.max(state.committedTo, lastCommitted, final ? chunkEnd : 0) },
  };
}

/** The words of one commit as a transcript line (null when there are none). */
export function lineOf(words: ReadonlyArray<MeetWord>): { startMs: number; endMs: number; text: string } | null {
  if (!words.length) return null;
  return { startMs: words[0].start, endMs: words[words.length - 1].end, text: words.map((w) => w.text).join(' ').replace(/\s+([,.!?;:])/g, '$1') };
}
