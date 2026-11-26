import type { FileCue } from '../../utils/subtitleFile';

/**
 * A take's timed words as caption cues for podcast:transcript (SRT and VTT
 * through utils/subtitleFile.ts, the same writer as the editor's caption
 * files). A cue ends at a speaker change, a sentence end once it has some
 * length, a pause, or the length limits. Pure (checked in podcast-feed.check.ts).
 */

export interface TimedWord { start: number; end: number; text: string; speaker?: string }

const MAX_SEC = 6;
const MAX_CHARS = 84;
const PAUSE_SEC = 1.2;

function breaksBefore(cur: TimedWord[], w: TimedWord, chars: number): boolean {
  if (cur.length === 0) return false;
  const last = cur[cur.length - 1];
  if (w.speaker !== cur[0].speaker) return true;
  if (w.start - last.end > PAUSE_SEC) return true;
  if (w.end - cur[0].start > MAX_SEC || chars + 1 + w.text.length > MAX_CHARS) return true;
  return /[.?!]$/.test(last.text) && chars > 30;
}

/** Cues in time order; words without text or with broken times are skipped. */
export function wordsToCues(words: ReadonlyArray<TimedWord>, names: ReadonlyMap<string, string> = new Map()): FileCue[] {
  const ok = words.filter((w) => w.text.trim() && Number.isFinite(w.start) && Number.isFinite(w.end) && w.end >= w.start)
    .map((w) => ({ ...w, text: w.text.trim() })).sort((a, b) => a.start - b.start);
  const cues: FileCue[] = [];
  let cur: TimedWord[] = [];
  let chars = 0;
  const flush = () => {
    if (!cur.length) return;
    const speaker = cur[0].speaker ? names.get(cur[0].speaker) ?? cur[0].speaker : undefined;
    cues.push({ start: cur[0].start, end: Math.max(cur[cur.length - 1].end, cur[0].start + 0.3), text: cur.map((w) => w.text).join(' '), ...(speaker ? { speaker } : {}) });
    cur = [];
    chars = 0;
  };
  for (const w of ok) {
    if (breaksBefore(cur, w, chars)) flush();
    chars += (cur.length ? 1 : 0) + w.text.length;
    cur.push(w);
  }
  flush();
  return cues;
}
