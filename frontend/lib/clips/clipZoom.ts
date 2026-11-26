/**
 * Auto-zoom for clips: where the punch-in zooms go, and how far in the
 * picture is at any moment. Pure, no imports.
 *
 * Twin: frontend/lib/clips/clipZoom.ts is the same file (checked by
 * utils/__checks__/clip-extras.check.ts). Change both. The review preview
 * scales the player with zoomAt, and the renderer writes the same curve as an
 * ffmpeg expression (services/clipExtrasGraph.ts), so what plays is what is made.
 *
 * Reference: Submagic's and Opus Clip's "auto zoom" (a short 10-20% punch-in
 * on the words a speaker leans on, eased in and out, never more than one
 * every few seconds) and CapCut's "zoom on beat". Emphasis is read without AI:
 * a word said louder than the speaker's usual level, a word stretched longer
 * than its letters need, a sentence that lands before a pause, a strong word
 * ("never", "biggest", "secret"), an exclamation, and the host's own K mark.
 */

/** How far in a punch goes: 1.15 shows 87% of the frame. */
export const ZOOM_PEAK = 1.15;
/** Seconds to ease in, and to ease back out. */
export const ZOOM_IN_SEC = 0.35;
export const ZOOM_OUT_SEC = 0.5;
/** How long a punch holds at its peak. */
export const ZOOM_HOLD_MIN_SEC = 1;
export const ZOOM_HOLD_MAX_SEC = 2.2;
/** Calm between two punches, end of one to start of the next. */
export const ZOOM_GAP_SEC = 2.5;
/** At most one punch per this much clip. */
export const ZOOM_EVERY_SEC = 6;
/** A word needs at least this much emphasis to earn a punch. */
export const ZOOM_MIN_SCORE = 2;
/** Where the zoom closes in, down the picture: faces sit in the upper part of a frame. */
export const ZOOM_ANCHOR_Y = 0.35;

/** A word in CLIP seconds. */
export interface ZoomWord { start: number; end: number; text: string }
export type ZoomReason = 'mark' | 'loud' | 'stress' | 'punch' | 'word';
export interface ZoomMoment {
  /** Starts easing in. */
  inAt: number;
  /** Fully in. */
  peakAt: number;
  /** Starts easing out. */
  outAt: number;
  /** Back to the whole frame. */
  endAt: number;
  why: ZoomReason;
}

export interface ZoomSignals {
  words: ReadonlyArray<ZoomWord>;
  lengthSec: number;
  /** Loudness 0..1 from the clip's start, `levelsPerSec` a second; null when unknown. */
  levels?: ReadonlyArray<number> | null;
  levelsPerSec?: number;
  /** The host's marks (K in the studio), CLIP seconds. */
  marks?: ReadonlyArray<number>;
  /** Spans kept still (the hook title, the end card), CLIP seconds. */
  avoid?: ReadonlyArray<readonly [number, number]>;
}

const STRONG = new Set([
  'never', 'always', 'every', 'everyone', 'everything', 'nobody', 'nothing', 'biggest', 'best', 'worst', 'most',
  'huge', 'insane', 'crazy', 'secret', 'mistake', 'important', 'actually', 'literally', 'exactly', 'absolutely',
  'love', 'hate', 'wrong', 'truth', 'million', 'billion', 'free', 'first', 'only', 'stop', 'must', 'why',
]);
const ENDS_SENTENCE = /[.!?]["')\]]*$/;
const r3 = (n: number): number => Math.round(n * 1000) / 1000;

const bare = (text: string): string => text.toLowerCase().replace(/[^a-z0-9']/g, '');
const letters = (text: string): number => Math.max(1, bare(text).length);

function median(values: number[]): number {
  if (!values.length) return 0;
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

function quantile(values: number[], q: number): number {
  if (!values.length) return 0;
  const s = [...values].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.max(0, Math.floor(q * (s.length - 1))))];
}

/** The loudest level while a word is said; -1 when there are no levels there. */
function loudness(levels: ReadonlyArray<number>, per: number, w: ZoomWord): number {
  const from = Math.max(0, Math.floor(w.start * per));
  const to = Math.min(levels.length - 1, Math.ceil(w.end * per));
  let best = -1;
  for (let i = from; i <= to; i++) best = Math.max(best, levels[i]);
  return best;
}

/** What counts as "loud" in this clip: the top tenth of its speech, and clearly over the middle. */
function loudLine(levels: ReadonlyArray<number>): number {
  const voiced = levels.filter((l) => l > 0.02);
  if (voiced.length < 10) return Infinity;
  return Math.max(quantile(voiced, 0.9), median(voiced) * 1.25);
}

interface Scored { word: ZoomWord; score: number; why: ZoomReason }

/** How much each word is leaned on, with the strongest reason. */
export function emphasisScores(s: Pick<ZoomSignals, 'words' | 'levels' | 'levelsPerSec'>): Scored[] {
  const words = s.words;
  const pace = median(words.map((w) => (w.end - w.start) / letters(w.text)));
  const levels = s.levels ?? null;
  const per = s.levelsPerSec ?? 20;
  const line = levels ? loudLine(levels) : Infinity;
  return words.map((w, i) => {
    const parts: Array<[ZoomReason, number]> = [];
    const next = words[i + 1];
    const pause = next ? next.start - w.end : Infinity;
    if (STRONG.has(bare(w.text))) parts.push(['word', 1]);
    if (/!["')\]]*$/.test(w.text)) parts.push(['punch', 1.5]);
    if (/\d/.test(w.text)) parts.push(['word', 0.5]);
    if (ENDS_SENTENCE.test(w.text) && pause >= 0.45) parts.push(['punch', 1]);
    if (pace > 0 && letters(w.text) >= 3 && (w.end - w.start) / letters(w.text) > pace * 1.8) parts.push(['stress', 1]);
    if (levels && loudness(levels, per, w) >= line) parts.push(['loud', 2]);
    const score = parts.reduce((sum, [, n]) => sum + n, 0);
    const why = parts.reduce<[ZoomReason, number]>((best, p) => (p[1] > best[1] ? p : best), ['word', 0])[0];
    return { word: w, score, why };
  });
}

/** A punch landing on `at` (the stressed word's start), holding to `holdTo`. */
function punch(at: number, holdTo: number, why: ZoomReason): ZoomMoment {
  const peakAt = Math.max(ZOOM_IN_SEC, at);
  const outAt = Math.min(peakAt + ZOOM_HOLD_MAX_SEC, Math.max(peakAt + ZOOM_HOLD_MIN_SEC, holdTo));
  return { inAt: r3(peakAt - ZOOM_IN_SEC), peakAt: r3(peakAt), outAt: r3(outAt), endAt: r3(outAt + ZOOM_OUT_SEC), why };
}

/** The host's marks as punches: a mark is pressed just after the moment, so it lands on the word said ~2 s before. */
function markPunches(words: ReadonlyArray<ZoomWord>, marks: ReadonlyArray<number>): Array<{ m: ZoomMoment; score: number }> {
  const out: Array<{ m: ZoomMoment; score: number }> = [];
  for (const mark of marks) {
    const aim = mark - 2;
    let best: ZoomWord | null = null;
    for (const w of words) {
      if (w.start < mark - 6 || w.start > mark) continue;
      if (!best || Math.abs(w.start - aim) < Math.abs(best.start - aim)) best = w;
    }
    const at = best ? best.start : Math.max(0, aim);
    out.push({ m: punch(at, (best ? best.end : at) + 0.8, 'mark'), score: 10 });
  }
  return out;
}

const overlaps = (m: ZoomMoment, a: number, b: number, pad: number): boolean => m.inAt < b + pad && m.endAt > a - pad;

/**
 * The punch-ins of a clip, in time order: the most leaned-on words first,
 * at most one every ZOOM_EVERY_SEC, ZOOM_GAP_SEC of calm between two, never
 * inside the hook title or the end card, never running past the end.
 */
export function zoomMoments(s: ZoomSignals): ZoomMoment[] {
  const length = s.lengthSec;
  if (!(length > 2)) return [];
  const fromWords = emphasisScores(s)
    .filter((e) => e.score >= ZOOM_MIN_SCORE)
    .map((e) => ({ m: punch(e.word.start, e.word.end + 0.6, e.why), score: e.score }));
  const candidates = [...markPunches(s.words, s.marks ?? []), ...fromWords]
    .sort((a, b) => b.score - a.score || a.m.peakAt - b.m.peakAt);
  const most = Math.max(1, Math.floor(length / ZOOM_EVERY_SEC));
  const chosen: ZoomMoment[] = [];
  for (const { m } of candidates) {
    if (chosen.length >= most) break;
    if (m.inAt < 0 || m.endAt > length) continue;
    if ((s.avoid ?? []).some(([a, b]) => overlaps(m, a, b, 0.2))) continue;
    if (chosen.some((c) => overlaps(m, c.inAt, c.endAt, ZOOM_GAP_SEC))) continue;
    chosen.push(m);
  }
  return chosen.sort((a, b) => a.inAt - b.inAt);
}

const smooth = (u: number): number => { const c = Math.min(1, Math.max(0, u)); return c * c * (3 - 2 * c); };

/** How far in the picture is at clip time `t`: 1 is the whole frame, ZOOM_PEAK fully in. */
export function zoomAt(moments: ReadonlyArray<ZoomMoment>, t: number): number {
  let z = 0;
  for (const m of moments) {
    if (t < m.inAt || t > m.endAt) continue;
    z += smooth((t - m.inAt) / (m.peakAt - m.inAt)) - smooth((t - m.outAt) / (m.endAt - m.outAt));
  }
  return 1 + (ZOOM_PEAK - 1) * Math.min(1, Math.max(0, z));
}

/** Words from source seconds to the clip's own: the ones inside [startSec, endSec), shifted to start at 0. */
export function clipZoomWords(words: ReadonlyArray<ZoomWord>, startSec: number, endSec: number): ZoomWord[] {
  return words
    .filter((w) => (w.start + w.end) / 2 >= startSec && (w.start + w.end) / 2 < endSec)
    .map((w) => ({ start: r3(Math.max(0, w.start - startSec)), end: r3(Math.min(endSec, w.end) - startSec), text: w.text }));
}
