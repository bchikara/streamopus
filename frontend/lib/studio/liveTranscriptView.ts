/**
 * The studio's live transcript as the crew reads it (backend
 * services/liveTranscript/). Pure: search as you type, stepping through the
 * matches, merging lines that arrive live, highlight state. Checked by
 * lib/studio/__checks__/live-transcript-view.check.mjs.
 *
 * Search follows Zoom's and Teams' live transcript: the query never hides
 * lines (the words around a match are the context you came for), it lights
 * every match and steps through them with "2 of 5", newest last.
 */

export interface LiveLine { id: string; userId: string; name: string; startMs: number; endMs: number; text: string }
export type LiveState = 'ok' | 'off' | 'not-recording' | 'paused' | 'meeting';

/** Adds lines that arrived live, once each, in time order. */
export function mergeLive(prev: ReadonlyArray<LiveLine>, incoming: ReadonlyArray<LiveLine>): LiveLine[] {
  const seen = new Set(prev.map((l) => l.id));
  const fresh = incoming.filter((l) => l && typeof l.id === 'string' && !seen.has(l.id));
  if (!fresh.length) return prev as LiveLine[];
  return [...prev, ...fresh].sort((a, b) => a.startMs - b.startMs);
}

const fold = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
export const queryTerms = (q: string): string[] => fold(q).split(/\s+/).filter(Boolean);

/** Ids of the lines holding every word of the query (speaker name included), in time order. */
export function matchIds(lines: ReadonlyArray<LiveLine>, query: string): string[] {
  const terms = queryTerms(query);
  if (!terms.length) return [];
  return lines.filter((l) => { const hay = fold(`${l.name} ${l.text}`); return terms.every((t) => hay.includes(t)); }).map((l) => l.id);
}

/** The next match index going `dir` from `at`, wrapping round; -1 when there are none. */
export function stepMatch(at: number, total: number, dir: 1 | -1): number {
  if (total <= 0) return -1;
  if (at < 0) return dir === 1 ? 0 : total - 1;
  return (at + dir + total) % total;
}

/** "3 of 7", "No matches", or nothing when not searching. */
export function matchLabel(at: number, total: number, query: string): string {
  if (!queryTerms(query).length) return '';
  if (!total) return 'No matches';
  return `${Math.max(0, at) + 1} of ${total}`;
}

/** Pieces of a line's text with the query's words marked, for drawing the highlight in place. */
export function markPieces(text: string, query: string): Array<{ text: string; hit: boolean }> {
  const terms = queryTerms(query);
  if (!terms.length) return [{ text, hit: false }];
  const lower = fold(text);
  const hits: Array<[number, number]> = [];
  for (const t of terms) {
    let i = lower.indexOf(t);
    while (i >= 0) { hits.push([i, i + t.length]); i = lower.indexOf(t, i + t.length); }
  }
  hits.sort((a, b) => a[0] - b[0]);
  const out: Array<{ text: string; hit: boolean }> = [];
  let pos = 0;
  for (const [from, to] of hits) {
    if (to <= pos) continue;
    const start = Math.max(from, pos);
    if (start > pos) out.push({ text: text.slice(pos, start), hit: false });
    out.push({ text: text.slice(start, to), hit: true });
    pos = to;
  }
  if (pos < text.length) out.push({ text: text.slice(pos), hit: false });
  return out;
}

/** The one calm line above the transcript, or null when lines simply flow. */
export function stateLine(on: boolean, state: LiveState, trouble: 'busy' | 'down' | null, empty: boolean): string | null {
  if (!on) return 'Turn on the live transcript to read along, search and highlight lines while you record. Guests see nothing new.';
  if (state === 'not-recording') return 'Lines appear here while you record a take.';
  if (state === 'paused') return 'Recording is paused. Nothing is transcribed until it resumes.';
  if (trouble) return 'The live transcript is unavailable right now. Cue keeps trying; the take\'s full transcript is made after it ends.';
  if (empty) return 'Lines appear here as people talk.';
  return null;
}
