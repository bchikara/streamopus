/**
 * The caption engine: from the take's timed words and the edit's clips, the
 * cues to show, in EDITED time, with every word's timing for word-level
 * animation. Pure, deterministic and dependency-free (type imports and the
 * sibling captionLook.ts only): the export engine runs or ports this file
 * and must get the same cues for the same input.
 * Checked by lib/edit/__checks__/captions.check.mjs.
 *
 * RULES, in the order they apply.
 * 1. Runs. Clips are walked in play order; clips that continue each other in
 *    the take (one ends where the next starts) form one run. A run boundary
 *    is a cut: no cue ever spans it, and a cue never shows past it.
 * 2. Kept words. A word belongs to a run when at least half of it (or, with
 *    no length, its start) is inside the run's take time. Its edited times
 *    are its take times moved into the run and clipped to it. Words are taken
 *    in the order said (take order) within a run, runs in play order. Words
 *    whose start is inside a `hidden` range, or whose text is empty, are left
 *    out and end the cue they would have been in.
 * 3. Text. The look's case is applied. Words are joined with a space, except
 *    between two characters of scripts written without spaces (Han, kana,
 *    Thai). Width is counted in units (captionLook.ts widthOf: CJK and emoji
 *    count 2).
 * 4. New cue (hard break) before a word when: it is the first of a run;
 *    the speaker changes; the silence before it is at least PAUSE_CUE_SEC;
 *    a manual split is set at it; a hidden word was skipped before it; or a
 *    manual line break is set at it and the look has one line. A manual join
 *    at a word removes the speaker and silence breaks there (never a cut, a
 *    hidden word or a split).
 * 5. Lines. A line takes words while it stays within the line capacity
 *    (captionLook.ts lineCapacity: `maxChars`, lowered when that many units
 *    would not fit the safe width) and `maxWords`. When it fills up, the
 *    break moves back to a better place among the words that keep the line
 *    at least MIN_FILL full: breakScore prefers sentence ends, then commas,
 *    pauses and the word before a conjunction or preposition, and avoids
 *    ending a line on an article, preposition, conjunction or subject
 *    pronoun ("the | idea"). A word longer than a whole line gets a line of
 *    its own. A manual line break ends the line.
 * 6. Cues hold up to `lines` lines. A sentence end ends the line and the cue
 *    (the next sentence starts a new cue) once the cue holds at least
 *    MIN_SENTENCE_WORDS words, unless joined there. A cue ends before its
 *    words would run longer than MAX_CUE_SEC (at the best break inside that
 *    span). On a cue's last line, when ORPHAN_WORDS or fewer words of the
 *    sentence (or of the stretch) would be left for the next cue, the line
 *    ends earlier at its best break, kept at least ORPHAN_FILL full.
 * 7. Timing. A cue starts when its first word starts. It ends HOLD_SEC after
 *    its last word, at least MIN_CUE_SEC after its start, and at most
 *    MAX_CUE_SEC; but never after the next cue starts or the run ends (both
 *    win over the minimum). A gap to the next cue in the same run shorter
 *    than CLOSE_GAP_SEC is closed (no flicker). Every cue shows at least
 *    MIN_SHOW_SEC: a cue starting sooner after the previous one (a word with
 *    no length, two people at once) starts when the previous one ends,
 *    which then ends MIN_SHOW_SEC after its start. A cue left with no time
 *    before the cut is dropped. Times are rounded to ms.
 * 8. Ids. `q<ms of the first word's take start>`, unique within the result.
 *
 * ANIMATIONS (state of each word at edited time t; captionLook.ts
 * wordStates / cueScale compute them). The active word is the last word of
 * the cue whose start <= t (the first word before any has started):
 * - none: all words in `color`.
 * - word: the active word in `highlight`, the others in `color`.
 * - box: the active word in `activeText` on a `highlight` pill (radius em).
 * - karaoke: words before the active one in `highlight`; the active word
 *   filled left to right by (t - start) / (end - start); later words `color`.
 * - pop: as `word`, and the whole cue scales from POP_FROM to 1 over POP_SEC
 *   after its start (ease-out cubic), anchored at its own centre.
 * - reveal: a word is invisible before its start and fades in over
 *   REVEAL_SEC; lines are laid out for the whole cue, so nothing moves.
 */

import { applyCase, lineCapacity, resolveLook, widthOf, type CaptionFormat, type CaptionLook, type EditCaptions } from './captionLook';
import { editedLength, hasSound, sameRun, speedOf } from './clipTime';
import { srtOf, vttOf, type FileCue } from './subtitleFile';

export interface CaptionWordIn { start: number; end: number; text: string; speaker?: string }
/** A clip with its timing (lib/edit/clipTime.ts): captions follow its speed; reversed clips and freeze frames are silent and have none. */
export interface CaptionClipIn { start: number; end: number; speed?: number; reverse?: boolean; hold?: number }

export interface CueWord {
  /** As shown (case applied). */
  text: string;
  /** As in the transcript. */
  raw: string;
  /** EDITED seconds. */
  start: number;
  end: number;
  /** Take (SOURCE) second the word starts at: the anchor for splits, joins, line breaks and hiding. */
  source: number;
  /** Index in the transcript's words. */
  index: number;
  /** The joiner before this word on its line: ' ' or '' (first word: ''). */
  gap: string;
}
export interface CueLine { words: CueWord[]; text: string; width: number }
export interface Cue {
  id: string;
  /** EDITED seconds. */
  start: number;
  end: number;
  lines: CueLine[];
  /** Lines joined by '\n'. */
  text: string;
  speaker?: string;
  /** Which run (stretch between cuts) the cue is in, in play order. */
  run: number;
}

export const PAUSE_CUE_SEC = 0.8;
export const MIN_CUE_SEC = 0.8;
export const MAX_CUE_SEC = 7;
export const HOLD_SEC = 0.3;
export const CLOSE_GAP_SEC = 0.35;
/** The least time a cue is shown; a cue starting sooner after the one before (words with no length, people talking at once) starts that much later. */
export const MIN_SHOW_SEC = 0.05;
export const MIN_FILL = 0.55;
/** A sentence end ends the line and the cue once the cue holds this many words. */
export const MIN_SENTENCE_WORDS = 3;
/** Rule 6: a cue's last line ends early rather than leave this many words or fewer of a sentence (or of a stretch) to the next cue; the earlier break keeps the line ORPHAN_FILL full. */
export const ORPHAN_WORDS = 2;
export const ORPHAN_FILL = 0.4;
const EPS = 0.0005;
const round3 = (n: number) => Math.round(n * 1000) / 1000;

/** `speed`: source seconds per edited second. */
interface Run { start: number; end: number; from: number; speed: number }
interface Tok { text: string; raw: string; width: number; start: number; end: number; source: number; index: number; speaker?: string; hard: boolean; joined: boolean; line: boolean }

/** Rule 1: clips in play order, merged where they continue each other in the take at the same speed. Silent clips (reversed, frozen) have no run. */
export function runsOf(clips: ReadonlyArray<CaptionClipIn>): Run[] {
  const out: Run[] = [];
  let at = 0;
  let prev: CaptionClipIn | null = null;
  for (const c of clips) {
    const last = out[out.length - 1];
    if (hasSound(c)) {
      if (last && prev && Math.abs(last.end - c.start) <= EPS && sameRun(prev, c)) last.end = c.end;
      else out.push({ start: c.start, end: c.end, from: at, speed: speedOf(c) });
    }
    prev = c;
    at += editedLength(c);
  }
  return out;
}

/** Where a SOURCE moment of a run plays, in EDITED seconds. */
const editedIn = (run: Run, source: number) => run.from + (source - run.start) / run.speed;

const NO_SPACE = /[぀-ヿ㐀-䶿一-鿿豈-﫿฀-๿ｦ-ﾟ]/u;
/** Rule 3: what goes between two words on a line. */
export function joiner(prev: string, next: string): string {
  const a = Array.from(prev).pop() ?? '';
  const b = Array.from(next)[0] ?? '';
  return NO_SPACE.test(a) && NO_SPACE.test(b) ? '' : ' ';
}

const inRanges = (t: number, ranges: ReadonlyArray<{ start: number; end: number }>) => ranges.some((r) => t >= r.start - EPS && t < r.end - EPS);
const hasAt = (list: ReadonlyArray<number>, t: number) => list.some((x) => Math.abs(x - t) <= EPS);

/** Rules 2 to 4: the words of one run as tokens, with the hard breaks marked. */
function tokensOf(words: ReadonlyArray<CaptionWordIn>, order: number[], run: Run, cap: EditCaptions, look: CaptionLook): Tok[] {
  const out: Tok[] = [];
  let skipped = false;
  const hidden = cap.hidden ?? [];
  for (const i of order) {
    const w = words[i];
    if (w.end < run.start - EPS || w.start >= run.end - EPS) continue;
    const len = w.end - w.start;
    const kept = Math.min(w.end, run.end) - Math.max(w.start, run.start);
    const inside = len <= EPS ? w.start >= run.start - EPS && w.start < run.end - EPS : kept >= len / 2 - EPS;
    if (!inside) continue;
    const raw = w.text.trim();
    if (!raw || inRanges(w.start, hidden)) { skipped = true; continue; }
    const text = applyCase(raw, look.case);
    const source = round3(w.start);
    const prev = out[out.length - 1];
    const start = round3(editedIn(run, Math.max(w.start, run.start)));
    const end = Math.max(start, round3(editedIn(run, Math.min(w.end, run.end))));
    const joined = hasAt(cap.joins ?? [], source);
    const line = hasAt(cap.lineBreaks ?? [], source);
    const soft = prev ? (w.speaker !== prev.speaker || start - prev.end >= PAUSE_CUE_SEC) : false;
    const hard = !prev || skipped || hasAt(cap.splits ?? [], source) || (line && look.lines === 1) || (soft && !joined);
    out.push({ text, raw, width: widthOf(text), start, end, source, index: i, speaker: w.speaker, hard, joined, line });
    skipped = false;
  }
  return out;
}

const SENTENCE = /[.?!…。？！]["'”’)\]]*$/u;
const CLAUSE = /[,;:、，；：—–]["'”’)\]]*$/u;
const LEADS = new Set(['and', 'but', 'or', 'so', 'because', 'that', 'which', 'who', 'when', 'where', 'while', 'if', 'then', 'to', 'of', 'in', 'on', 'at', 'for', 'with', 'from', 'about', 'like', 'than', 'as']);
const GLUE = new Set(['a', 'an', 'the', 'my', 'your', 'our', 'their', 'his', 'her', 'its', 'this', 'these', 'those', 'to', 'of', 'in', 'on', 'at', 'for', 'with', 'from', 'by', 'and', 'or', 'but', 'i', 'we', 'you', 'they', 'very', 'so', 'not', "don't", "i'm", "it's"]);
const bare = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}']/gu, '');

/** How good a place the gap before token k is for a break (higher is better). */
export function breakScore(prev: { raw: string; end: number }, next: { raw: string; start: number }): number {
  let s = 0;
  if (SENTENCE.test(prev.raw)) s += 6;
  else if (CLAUSE.test(prev.raw) || /^[—–-]/.test(next.raw)) s += 4;
  const pause = next.start - prev.end;
  if (pause >= 0.3) s += 2; else if (pause >= 0.15) s += 1;
  if (LEADS.has(bare(next.raw))) s += 1.5;
  if (GLUE.has(bare(prev.raw)) && !SENTENCE.test(prev.raw) && !CLAUSE.test(prev.raw)) s -= 4;
  return s;
}

const strong = (t: Tok[], k: number) => k > 0 && SENTENCE.test(t[k - 1].raw);

const sentenceStop = (t: Tok[], cueStart: number, k: number) => strong(t, k) && !t[k].joined && k - cueStart >= MIN_SENTENCE_WORDS;

/** Rule 5: where the line starting at token `a` ends (exclusive), within [a, b). */
function fillLine(t: Tok[], a: number, b: number, cap: number, maxWords: number, cueStart: number): number {
  let width = t[a].width;
  let e = a + 1;
  while (e < b && !t[e].line && !sentenceStop(t, cueStart, e)) {
    const w = width + joiner(t[e - 1].text, t[e].text).length + t[e].width;
    if (w > cap || (maxWords > 0 && e - a >= maxWords)) break;
    width = w; e++;
  }
  if (e >= b || t[e].line || sentenceStop(t, cueStart, e)) return e;
  let best = e;
  let bestValue = breakScore(t[e - 1], t[e]) + 2;
  let w = t[a].width;
  for (let p = a + 1; p < e; p++) {
    const fill = maxWords > 0 && maxWords <= e - a ? (p - a) / maxWords : w / cap;
    if (fill >= MIN_FILL) {
      const value = breakScore(t[p - 1], t[p]) + 2 * fill;
      if (value > bestValue) { best = p; bestValue = value; }
    }
    w += joiner(t[p - 1].text, t[p].text).length + t[p].width;
  }
  return best;
}

/** Rule 6: the end of the stretch one cue may cover from `a`, held to MAX_CUE_SEC at the best break. */
function durationLimit(t: Tok[], a: number, b: number): number {
  let m = a + 1;
  while (m < b && t[m].end - t[a].start <= MAX_CUE_SEC) m++;
  if (m >= b) return b;
  let best = m;
  let bestValue = -Infinity;
  for (let p = a + 1; p <= m; p++) {
    const value = breakScore(t[p - 1], t[p]) - (t[p].joined ? 10 : 0) + (p - a) * 0.01;
    if (value > bestValue) { best = p; bestValue = value; }
  }
  return best;
}

/**
 * Rule 6, last line: when only ORPHAN_WORDS or fewer words of the sentence
 * would be left for the next cue, end this line earlier at its best break
 * (kept at least ORPHAN_FILL full) so the sentence's end is not shown alone.
 */
function avoidOrphan(t: Tok[], a: number, e: number, b: number, cap: number): number {
  if (e >= b || t[e].hard) return e;
  let s = e;
  while (s < b && s - e < ORPHAN_WORDS && !strong(t, s + 1)) s++;
  if (s - e >= ORPHAN_WORDS) return e;
  let best = e;
  let bestValue = -Infinity;
  let w = t[a].width;
  for (let p = a + 1; p < e; p++) {
    if (w / cap >= ORPHAN_FILL) {
      const value = breakScore(t[p - 1], t[p]);
      if (value >= bestValue) { best = p; bestValue = value; }
    }
    w += joiner(t[p - 1].text, t[p].text).length + t[p].width;
  }
  return best;
}

function lineOf(t: Tok[], a: number, e: number): CueLine {
  const words: CueWord[] = [];
  let text = '';
  for (let k = a; k < e; k++) {
    const gap = k === a ? '' : joiner(t[k - 1].text, t[k].text);
    text += gap + t[k].text;
    words.push({ text: t[k].text, raw: t[k].raw, start: t[k].start, end: t[k].end, source: t[k].source, index: t[k].index, gap });
  }
  return { words, text, width: widthOf(text) };
}

/** Rules 5 and 6 over one stretch between hard breaks. */
function packGroup(t: Tok[], a: number, b: number, look: CaptionLook, cap: number, run: number, out: Cue[]): void {
  let i = a;
  while (i < b) {
    const limit = durationLimit(t, i, b);
    const lines: CueLine[] = [];
    let j = i;
    for (let l = 0; l < look.lines && j < limit; l++) {
      let e = fillLine(t, j, limit, cap, look.maxWords, i);
      if (l === look.lines - 1) e = avoidOrphan(t, j, e, limit, cap);
      lines.push(lineOf(t, j, e));
      j = e;
      if (j < limit && sentenceStop(t, i, j)) break;
    }
    out.push({ id: '', start: t[i].start, end: t[j - 1].end, lines, text: lines.map((x) => x.text).join('\n'), speaker: t[i].speaker, run });
    i = j;
  }
}

/** Rule 7 over the cues of one run. */
function time(cues: Cue[], runEnd: number): void {
  let prevEnd = -Infinity;
  for (let k = 0; k < cues.length; k++) {
    const c = cues[k];
    const start = Math.max(c.start, prevEnd);
    const next = k + 1 < cues.length ? Math.max(cues[k + 1].start, start + MIN_SHOW_SEC) : runEnd;
    const last = c.lines[c.lines.length - 1].words;
    const wordsEnd = last[last.length - 1].end;
    let end = Math.min(Math.max(wordsEnd + HOLD_SEC, start + MIN_CUE_SEC), start + MAX_CUE_SEC, next, runEnd);
    if (k + 1 < cues.length && next - end < CLOSE_GAP_SEC && next - start <= MAX_CUE_SEC) end = Math.min(next, runEnd);
    c.start = round3(start);
    c.end = round3(Math.max(end, Math.min(start + MIN_SHOW_SEC, runEnd)));
    prevEnd = c.end;
  }
}

/**
 * The cues of an edit. `words`: the take's transcript (SOURCE seconds);
 * `clips`: EditDoc.clips in play order; `captions`: EditDoc.captions;
 * `format`: the canvas, which sets how much fits on a line. `capacity`, when
 * given, is a line's width units instead of what fits the canvas (caption
 * files use the subtitle standard, captionFiles.ts).
 */
export function buildCues(words: ReadonlyArray<CaptionWordIn>, clips: ReadonlyArray<CaptionClipIn>, captions: EditCaptions, format: CaptionFormat, capacity?: number): Cue[] {
  const look = resolveLook(captions);
  const cap = capacity ?? lineCapacity(look, format);
  const order = words.map((_, i) => i).sort((x, y) => words[x].start - words[y].start || x - y);
  const out: Cue[] = [];
  runsOf(clips).forEach((run, r) => {
    const t = tokensOf(words, order, run, captions, look);
    const first = out.length;
    let a = 0;
    for (let k = 1; k <= t.length; k++) if (k === t.length || t[k].hard) { packGroup(t, a, k, look, cap, r, out); a = k; }
    time(out.slice(first), round3(editedIn(run, run.end)));
  });
  for (let k = out.length - 1; k >= 0; k--) if (out[k].end <= out[k].start) out.splice(k, 1);
  const used = new Set<string>();
  for (const c of out) {
    let id = `q${Math.round(c.lines[0].words[0].source * 1000)}`;
    while (used.has(id)) id += 'x';
    used.add(id);
    c.id = id;
  }
  return out;
}

/** The cue showing at EDITED time `t`, or null. */
export function cueAt(cues: ReadonlyArray<Cue>, t: number): Cue | null {
  let lo = 0;
  let hi = cues.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (cues[mid].end <= t) lo = mid + 1;
    else if (cues[mid].start > t) hi = mid - 1;
    else return cues[mid];
  }
  return null;
}

/** File text of a cue: the transcript's words (no case styling), on the cue's lines. */
const fileText = (c: Cue) => c.lines.map((l) => l.words.map((w) => w.gap + w.raw).join('')).join('\n');

/** The cues as file cues (subtitleFile.ts); with `names`, each carries its speaker's name (a label with no entry stays as it is). */
export function fileCuesOf(cues: ReadonlyArray<Cue>, names?: Readonly<Record<string, string>>): FileCue[] {
  return cues.map((c) => ({ start: c.start, end: c.end, text: fileText(c), ...(names && c.speaker ? { speaker: names[c.speaker] ?? c.speaker } : {}) }));
}

/** SubRip subtitles of the cues (edited times); `names` adds speaker names. */
export const cuesToSrt = (cues: ReadonlyArray<Cue>, names?: Readonly<Record<string, string>>): string => srtOf(fileCuesOf(cues, names));

/** WebVTT subtitles of the cues (edited times); `names` adds speaker names. */
export const cuesToVtt = (cues: ReadonlyArray<Cue>, names?: Readonly<Record<string, string>>): string => vttOf(fileCuesOf(cues, names));
