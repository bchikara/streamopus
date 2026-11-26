import { quietLevel, PEAKS_PER_SEC, type CleanupWord } from './cleanupDetect';

/**
 * Tighten: long stretches with little in them, offered for SHORTENING, never
 * for removal. Pure; checked by utils/__checks__/retake-find.check.ts.
 *
 * What Clean up already covers is left to it: silences of at least
 * `minSilence` (utils/cleanupDetect.ts findSilences) and still pauses
 * (utils/boringDetect.ts). This looks at what those miss:
 * - slow: a speaker taking their time, under SLOW_WPM words a minute of
 *   talking time with many medium pauses (each shorter than a silence, so
 *   Clean up never sees them) or many hesitations. Tightening shortens each
 *   medium pause to a beat; no word is touched.
 * - crosstalk: people talking over each other for a while at low level
 *   (side chat, murmuring). Shortening keeps the first and last seconds and
 *   cuts the middle at word edges.
 * Pauses with sound in them (laughter, music) are left alone when the
 * waveform is known.
 */

export type DullKind = 'slow' | 'crosstalk';
export interface DullStretch {
  id: string; kind: DullKind; start: number; end: number; wordFrom: number; wordTo: number;
  /** Words a minute of talking time (long silences taken out). */
  wpm: number;
  /** Seconds of medium pauses inside (slow), or of talking over each other (crosstalk). */
  pauseSec: number;
  speakers: string[];
  /** What tightening removes, in source seconds, in order. */
  cuts: Array<{ start: number; end: number }>;
  saves: number;
}
export interface TightenOptions {
  duration: number;
  /** Pauses this long or longer are Clean up's silences. */
  minSilence?: number;
  /** The loudest of every track per 10 ms frame (0..255), or empty when the sound is not known yet. */
  levels?: Uint8Array;
}

const WINDOW_SEC = 20;
const SLOW_WPM = 105;
const SLOW_PAUSE_SEC = 2.5;
const HESITANT_COUNT = 5;
const HESITANT_WPM = 130;
const MEDIUM_PAUSE_SEC = 0.45;
/** Each medium pause is shortened to this. */
const BEAT_SEC = 0.3;
const MIN_SAVES_SEC = 1.5;
const DEFAULT_MIN_SILENCE = 1.2;
/** Crosstalk: this much talking over each other in CROSS_WINDOW_SEC... */
const CROSS_SEC = 3;
const CROSS_SEC_NO_LEVELS = 5;
const CROSS_WINDOW_SEC = 10;
/** ...for at least this long, quieter than this share of the take's speech level. */
const CROSS_MIN_SEC = 8;
const CROSS_LOW_SHARE = 0.45;
/** Seconds kept at each end of a shortened crosstalk stretch. */
const CROSS_KEEP_SEC = 2;
/** A pause counts as quiet when at most this share of its frames is loud. */
const LOUD_SHARE = 0.3;

const HESITATION = /^(u+h+m*|u+m+|e+r+m*|a+h+|h+m+|m+h*m+)$/;
const norm = (text: string) => text.toLowerCase().replace(/^[^\p{L}\p{N}']+|[^\p{L}\p{N}']+$/gu, '');
const round3 = (n: number) => Math.round(n * 1000) / 1000;

interface Gap { start: number; end: number; after: number }
interface Ctx { words: ReadonlyArray<CleanupWord>; minSilence: number; levels: Uint8Array; quiet: number; gaps: Gap[] }

/** Holes in the union of all words (nobody talking), each with the word it follows. */
function holes(words: ReadonlyArray<CleanupWord>): Gap[] {
  const out: Gap[] = [];
  let reach = words.length ? words[0].end : 0;
  for (let i = 1; i < words.length; i++) {
    if (words[i].start > reach) out.push({ start: reach, end: words[i].start, after: i - 1 });
    reach = Math.max(reach, words[i].end);
  }
  return out;
}

function loudShare(c: Ctx, start: number, end: number): number {
  if (c.levels.length === 0) return 0;
  const a = Math.max(0, Math.floor(start * PEAKS_PER_SEC));
  const b = Math.min(c.levels.length, Math.ceil(end * PEAKS_PER_SEC));
  if (b <= a) return 0;
  let loud = 0;
  for (let k = a; k < b; k++) if (c.levels[k] > c.quiet) loud++;
  return loud / (b - a);
}

/** Index of the first gap ending after `t` (gaps are in order and do not overlap). */
function firstGap(c: Ctx, t: number): number {
  let lo = 0;
  let hi = c.gaps.length;
  while (lo < hi) { const mid = (lo + hi) >> 1; if (c.gaps[mid].end <= t) lo = mid + 1; else hi = mid; }
  return lo;
}

/** Medium pauses between start and end. */
function gapsIn(c: Ctx, start: number, end: number): Gap[] {
  const out: Gap[] = [];
  for (let k = firstGap(c, start); k < c.gaps.length && c.gaps[k].start < end; k++) {
    const g = c.gaps[k];
    const len = g.end - g.start;
    if (len >= MEDIUM_PAUSE_SEC && len < c.minSilence) out.push(g);
  }
  return out;
}

/** Seconds of long silence (Clean up's) between start and end. */
function longSilence(c: Ctx, start: number, end: number): number {
  let s = 0;
  for (let k = firstGap(c, start); k < c.gaps.length && c.gaps[k].start < end; k++) {
    const g = c.gaps[k];
    if (g.end - g.start >= c.minSilence) s += Math.min(end, g.end) - Math.max(start, g.start);
  }
  return s;
}

/** Marks words inside every slow window (two pointers over the words). */
function slowWords(c: Ctx): Uint8Array {
  const { words } = c;
  const slow = new Uint8Array(words.length);
  let b = 0;
  let hes = 0;
  const isHes = (i: number) => HESITATION.test(norm(words[i].text));
  for (let a = 0; a < words.length; a++) {
    if (b < a) { b = a; hes = 0; }
    while (b < words.length && words[b].end - words[a].start < WINDOW_SEC) { if (isHes(b)) hes++; b++; }
    if (b >= words.length) break;
    const start = words[a].start;
    const end = words[b].end;
    const talk = Math.max(1, end - start - longSilence(c, start, end));
    const wpm = ((b - a + 1) / talk) * 60;
    const pauses = gapsIn(c, start, end).reduce((s, g) => s + g.end - g.start, 0);
    if ((wpm < SLOW_WPM && pauses >= SLOW_PAUSE_SEC) || (hes >= HESITANT_COUNT && wpm < HESITANT_WPM)) for (let k = a; k <= b; k++) slow[k] = 1;
    if (isHes(a)) hes--;
  }
  return slow;
}

const speakersOf = (words: ReadonlyArray<CleanupWord>, a: number, b: number) => Array.from(new Set(words.slice(a, b + 1).map((w) => w.speaker).filter((s): s is string => Boolean(s))));

function slowStretch(c: Ctx, a: number, b: number): DullStretch | null {
  const start = c.words[a].start;
  const end = c.words[b].end;
  const cuts: Array<{ start: number; end: number }> = [];
  let pauseSec = 0;
  for (const g of gapsIn(c, start, end)) {
    pauseSec += g.end - g.start;
    if (loudShare(c, g.start, g.end) > LOUD_SHARE) continue;
    const cs = round3(g.start + BEAT_SEC / 2);
    const ce = round3(g.end - BEAT_SEC / 2);
    if (ce - cs >= 0.1) cuts.push({ start: cs, end: ce });
  }
  const saves = round3(cuts.reduce((s, x) => s + x.end - x.start, 0));
  if (saves < MIN_SAVES_SEC) return null;
  const talk = Math.max(1, end - start - longSilence(c, start, end));
  return { id: `d-${a}`, kind: 'slow', start: round3(start), end: round3(end), wordFrom: a, wordTo: b, wpm: Math.round(((b - a + 1) / talk) * 60), pauseSec: round3(pauseSec), speakers: speakersOf(c.words, a, b), cuts, saves };
}

/** Seconds of each whole second where two different speakers' words overlap. */
function overlapPerSecond(words: ReadonlyArray<CleanupWord>, duration: number): Float32Array {
  const per = new Float32Array(Math.max(1, Math.ceil(duration)) + 1);
  for (let i = 0; i < words.length; i++) {
    for (let k = i + 1; k < words.length && words[k].start < words[i].end; k++) {
      if (!words[i].speaker || !words[k].speaker || words[i].speaker === words[k].speaker) continue;
      const lo = words[k].start;
      const hi = Math.min(words[i].end, words[k].end);
      for (let t = Math.floor(lo); t < hi && t < per.length; t++) per[t] += Math.max(0, Math.min(hi, t + 1) - Math.max(lo, t));
    }
  }
  return per;
}

/** The level most speech reaches (95th percentile of the loud frames). */
function speechLevel(levels: Uint8Array): number {
  const hist = new Uint32Array(256);
  for (let i = 0; i < levels.length; i++) hist[levels[i]]++;
  let seen = 0;
  for (let v = 0; v < 256; v++) { seen += hist[v]; if (seen >= levels.length * 0.95) return v; }
  return 255;
}

function meanLevel(levels: Uint8Array, start: number, end: number): number {
  const a = Math.max(0, Math.floor(start * PEAKS_PER_SEC));
  const b = Math.min(levels.length, Math.ceil(end * PEAKS_PER_SEC));
  let s = 0;
  for (let k = a; k < b; k++) s += levels[k];
  return b > a ? s / (b - a) : 0;
}

/** Word-edge cut inside a crosstalk stretch: no word is clipped, the first and last seconds stay. */
function crossCut(words: ReadonlyArray<CleanupWord>, start: number, end: number): { start: number; end: number } | null {
  let cs = start + CROSS_KEEP_SEC;
  let ce = end - CROSS_KEEP_SEC;
  for (let moved = true; moved;) {
    moved = false;
    for (const w of words) {
      if (w.start < cs && w.end > cs) { cs = w.end; moved = true; }
      if (w.start < ce && w.end > ce) { ce = w.start; moved = true; }
    }
  }
  return ce - cs >= CROSS_KEEP_SEC ? { start: round3(cs), end: round3(ce) } : null;
}

function crosstalk(c: Ctx, duration: number): DullStretch[] {
  const per = overlapPerSecond(c.words, duration);
  const need = c.levels.length ? CROSS_SEC : CROSS_SEC_NO_LEVELS;
  const hot = new Uint8Array(per.length);
  let sum = 0;
  for (let t = 0; t < per.length; t++) {
    sum += per[t] - (t >= CROSS_WINDOW_SEC ? per[t - CROSS_WINDOW_SEC] : 0);
    if (sum >= need) for (let k = Math.max(0, t - CROSS_WINDOW_SEC + 1); k <= t; k++) if (per[k] > 0) hot[k] = 1;
  }
  const speech = c.levels.length ? speechLevel(c.levels) : 0;
  const out: DullStretch[] = [];
  for (let t = 0; t < hot.length; t++) {
    if (!hot[t]) continue;
    let u = t;
    while (u + 1 < hot.length && (hot[u + 1] || (u + 2 < hot.length && hot[u + 2]))) u++;
    const made = crossStretch(c, t, u + 1, speech);
    if (made) out.push(made);
    t = u;
  }
  return out;
}

function crossStretch(c: Ctx, start: number, end: number, speech: number): DullStretch | null {
  if (end - start < CROSS_MIN_SEC) return null;
  if (c.levels.length && meanLevel(c.levels, start, end) > speech * CROSS_LOW_SHARE) return null;
  const inside = c.words.map((w, i) => (w.end > start && w.start < end ? i : -1)).filter((i) => i >= 0);
  if (inside.length === 0) return null;
  const a = inside[0];
  const b = inside[inside.length - 1];
  const s = Math.min(start, c.words[a].start);
  const e = Math.max(end, c.words[b].end);
  const cut = crossCut(c.words, s, e);
  if (!cut) return null;
  const overlap = overlapPerSecond(c.words.slice(a, b + 1), e + 1).reduce((x, y) => x + y, 0);
  return { id: `x-${a}`, kind: 'crosstalk', start: round3(s), end: round3(e), wordFrom: a, wordTo: b, wpm: Math.round(((b - a + 1) / Math.max(1, e - s)) * 60), pauseSec: round3(overlap), speakers: speakersOf(c.words, a, b), cuts: [cut], saves: round3(cut.end - cut.start) };
}

/** Slow and crosstalk stretches, in order; a slow stretch that overlaps crosstalk is left to the crosstalk one. */
export function findDull(words: ReadonlyArray<CleanupWord>, opts: TightenOptions): DullStretch[] {
  if (words.length < 3) return [];
  const sorted = words.every((w, i) => i === 0 || w.start >= words[i - 1].start);
  if (!sorted) return [];
  const levels = opts.levels ?? new Uint8Array(0);
  const c: Ctx = { words, minSilence: opts.minSilence ?? DEFAULT_MIN_SILENCE, levels, quiet: levels.length ? quietLevel(levels) : 255, gaps: holes(words) };
  const cross = crosstalk(c, opts.duration);
  const slow = slowWords(c);
  const out: DullStretch[] = [...cross];
  for (let a = 0; a < words.length; a++) {
    if (!slow[a]) continue;
    let b = a;
    while (b + 1 < words.length && slow[b + 1]) b++;
    const made = slowStretch(c, a, b);
    if (made && !cross.some((x) => x.end > made.start && x.start < made.end)) out.push(made);
    a = b;
  }
  return out.sort((x, y) => x.start - y.start);
}
