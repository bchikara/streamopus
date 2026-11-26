import type { CleanupWord } from './cleanupDetect';

/**
 * Find retakes: places where a speaker starts a sentence or a whole passage
 * again, grouped with every attempt so the editor can keep one of them.
 * Pure (no I/O); checked by utils/__checks__/retake-find.check.ts.
 *
 * Wider than Clean up's short false starts (utils/retakeDetect.ts, kept as
 * it is): attempts up to RETAKE_WINDOW_SEC apart, a paragraph said twice
 * after "let me try that again", chains of three or more attempts, and the
 * host's K marks from the studio as a hint. The signals:
 * - the later attempt starts with the same three words, at the start of a
 *   phrase (after a pause, a sentence end, a break-off, another speaker; or a
 *   comma, which needs an exact repeat because "the more you practise, the
 *   more you learn" is not a retake);
 * - the earlier attempt's words come again, in order, at the start of the
 *   later one (longest common subsequence share);
 * - a cue phrase between them ("let me start again", "take two", "sorry,
 *   again", "from the top"), set apart from the sentence around it;
 * - a K mark near the restart.
 * A complete sentence said again with no cue and no mark is a retake only
 * when it is long, nearly identical and after a real pause, and never when
 * the same opening comes three or more times nearby (a chorus, a refrain).
 * The keeper is the LAST complete attempt; an attempt that breaks off is
 * never kept while a complete one exists.
 */

export const RETAKE_WINDOW_SEC = 90;
/** Another speaker may say this many words between attempts ("mm-hmm", "go ahead"); more is a conversation. */
const MAX_OTHER_WORDS = 4;
/** An earlier attempt longer than this many words is not compared (about two minutes of speech). */
const MAX_ATTEMPT_TOKENS = 300;
const MIN_ATTEMPT_TOKENS = 3;
const SAME_SHARE = 0.6;
const SAME_SHARE_HINTED = 0.5;
/** A complete passage said again with no cue or mark: this long, this alike, after this much pause. */
const REPEAT_MIN_TOKENS = 8;
const REPEAT_SHARE = 0.85;
const REPEAT_PAUSE_SEC = 0.8;
/** The same opening this many times nearby is a refrain, not a retake. */
const REFRAIN_COUNT = 3;
const HARD_PAUSE_SEC = 0.5;
const APART_SEC = 0.3;
/** A mark this long before the restart, or after it, points at it. */
const MARK_BEFORE_SEC = 4;
const MARK_AFTER_SEC = 3;
/** A cue phrase's sentences on each side, at most this many words. */
const CUE_SIDE_WORDS = 40;

export interface RetakeAttempt { from: number; to: number; start: number; end: number; complete: boolean }
export type RetakeReason = 'restart' | 'cue' | 'mark' | 'repeat';
export interface RetakeGroup {
  id: string; speaker?: string; attempts: RetakeAttempt[]; keeper: number;
  reason: RetakeReason; confidence: 'high' | 'medium'; similarity: number; cue?: string;
}
export interface RetakeOptions { marks?: ReadonlyArray<number>; windowSec?: number }

const HESITATION = /^(u+h+m*|u+m+|e+r+m*|a+h+|h+m+|m+h*m+)$/;
const CUES: ReadonlyArray<string[]> = [
  'let me start again', 'let me start over', 'let me try that again', 'let me try again', 'let me say that again', 'let me do that again',
  'let me redo that', 'let me rephrase that', 'let me rephrase', "i'll start again", "i'll start over", 'i will start again', "let's try that again",
  "let's do that again", "let's start again", 'take two', 'take 2', 'take three', 'take 3', 'sorry again', 'again sorry', 'from the top',
  'one more time', 'start over', 'scratch that', 'try that again', 'do that again', 'once more',
].map((c) => c.split(' '));

const norm = (text: string) => text.toLowerCase().replace(/[‘’]/g, "'").replace(/^[^\p{L}\p{N}']+|[^\p{L}\p{N}']+$/gu, '');
const endsSentence = (text: string) => /[.!?…]["')\]]*$/.test(text.trim());
const breaksOff = (text: string) => /[—–-]["')\]]*$|\.\.\.$|…$/.test(text.trim());
const endsClause = (text: string) => /[,;:]["')\]]*$/.test(text.trim());

/** 0 not a start, 1 soft (after a comma or a hesitation), 2 hard (pause, sentence end, break-off, another speaker, the start). */
type StartKind = 0 | 1 | 2;
interface Tok { w: number; t: string; kind: StartKind }
interface Cue { from: number; to: number; text: string }
interface Ctx {
  words: ReadonlyArray<CleanupWord>; toks: Tok[]; cues: Cue[]; marks: number[]; window: number;
  /** speaker + three tokens -> token positions that start a phrase, in order. */
  index: Map<string, number[]>;
}

function startKind(words: ReadonlyArray<CleanupWord>, i: number, plain: string[]): StartKind {
  if (i === 0) return 2;
  const prev = words[i - 1];
  if (prev.speaker !== words[i].speaker || words[i].start - prev.end >= HARD_PAUSE_SEC || endsSentence(prev.text) || breaksOff(prev.text)) return 2;
  if (endsClause(prev.text)) return 1;
  if (HESITATION.test(plain[i - 1])) return Math.max(1, i > 1 ? startKind(words, i - 1, plain) : 2) as StartKind;
  return 0;
}

function tokensOf(words: ReadonlyArray<CleanupWord>): Tok[] {
  const plain = words.map((w) => norm(w.text));
  const out: Tok[] = [];
  for (let i = 0; i < words.length; i++) {
    if (!plain[i] || HESITATION.test(plain[i])) continue;
    out.push({ w: i, t: plain[i], kind: startKind(words, i, plain) });
  }
  return out;
}

/** True when word `i` is set apart from what comes before it (a cue phrase must be). */
function apartBefore(words: ReadonlyArray<CleanupWord>, i: number): boolean {
  if (i === 0) return true;
  const prev = words[i - 1];
  return prev.speaker !== words[i].speaker || words[i].start - prev.end >= APART_SEC || /[,;:.!?…—–-]["')\]]*$/.test(prev.text.trim()) || HESITATION.test(norm(prev.text))
    || /^(okay|ok|sorry|alright|right|wait|oops|so|yeah)$/.test(norm(prev.text));
}
function apartAfter(words: ReadonlyArray<CleanupWord>, i: number): boolean {
  if (i === words.length - 1) return true;
  const next = words[i + 1];
  return next.speaker !== words[i].speaker || next.start - words[i].end >= APART_SEC || /[,;:.!?…—–-]["')\]]*$/.test(words[i].text.trim());
}

function cuesOf(words: ReadonlyArray<CleanupWord>, toks: Tok[]): Cue[] {
  const out: Cue[] = [];
  for (let k = 0; k < toks.length; k++) {
    for (const cue of CUES) {
      const last = k + cue.length - 1;
      if (last >= toks.length || !cue.every((c, n) => toks[k + n].t === c && words[toks[k + n].w].speaker === words[toks[k].w].speaker)) continue;
      if (!apartBefore(words, toks[k].w) || !apartAfter(words, toks[last].w)) continue;
      out.push({ from: k, to: last, text: cue.join(' ') });
      k = last;
      break;
    }
  }
  return out;
}

const keyAt = (c: Pick<Ctx, 'toks' | 'words'>, k: number): string | null => {
  if (k + 2 >= c.toks.length) return null;
  const sp = c.words[c.toks[k].w].speaker ?? '';
  if ((c.words[c.toks[k + 1].w].speaker ?? '') !== sp || (c.words[c.toks[k + 2].w].speaker ?? '') !== sp) return null;
  return `${sp}\u0001${c.toks[k].t} ${c.toks[k + 1].t} ${c.toks[k + 2].t}`;
};

function buildIndex(c: Pick<Ctx, 'toks' | 'words'>): Map<string, number[]> {
  const index = new Map<string, number[]>();
  for (let k = 0; k < c.toks.length; k++) {
    if (c.toks[k].kind === 0) continue;
    const key = keyAt(c, k);
    if (!key) continue;
    const list = index.get(key);
    if (list) list.push(k); else index.set(key, [k]);
  }
  return index;
}

/** How many of `a`'s tokens appear in `b`, in order (longest common subsequence), with one reused row. */
export function inOrder(a: ReadonlyArray<string>, b: ReadonlyArray<string>): number {
  return alignment(a, b).same;
}

/** The common subsequence's length and the shortest prefix of `b` that holds all of it. */
function alignment(a: ReadonlyArray<string>, b: ReadonlyArray<string>): { same: number; used: number } {
  const row = new Array<number>(b.length + 1).fill(0);
  for (let i = 1; i <= a.length; i++) {
    let diag = 0;
    for (let j = 1; j <= b.length; j++) {
      const keep = row[j];
      row[j] = a[i - 1] === b[j - 1] ? diag + 1 : Math.max(row[j], row[j - 1]);
      diag = keep;
    }
  }
  const same = row[b.length];
  let used = b.length;
  while (used > 0 && row[used - 1] === same) used--;
  return { same, used };
}

const timeOf = (c: Ctx, k: number) => c.words[c.toks[k].w].start;
const speakerOf = (c: Ctx, k: number) => c.words[c.toks[k].w].speaker;

/** Same-speaker tokens from..to (inclusive), as text, with where each one is. */
function textRun(c: Ctx, from: number, to: number, speaker: string | undefined): { text: string[]; at: number[] } {
  const text: string[] = [];
  const at: number[] = [];
  for (let k = from; k <= to && k < c.toks.length; k++) if (speakerOf(c, k) === speaker) { text.push(c.toks[k].t); at.push(k); }
  return { text, at };
}

const INTERJECTION = /^(okay|ok|sorry|alright|right|wait|oops|so|yeah|again)$/;

function otherWordsBetween(c: Ctx, fromWord: number, toWord: number, speaker: string | undefined): number {
  let n = 0;
  for (let i = fromWord; i < toWord; i++) if (c.words[i].speaker !== speaker && ++n > MAX_OTHER_WORDS) break;
  return n;
}

function refrain(c: Ctx, key: string, at: number): boolean {
  const list = c.index.get(key) ?? [];
  let n = 0;
  for (const k of list) if (Math.abs(timeOf(c, k) - at) <= c.window) n++;
  return n >= REFRAIN_COUNT;
}

/** Word index where the phrase holding word `w` ends (sentence end, break-off, pause, another speaker). */
function phraseEnd(words: ReadonlyArray<CleanupWord>, w: number): number {
  let i = w;
  while (i + 1 < words.length) {
    const cur = words[i];
    const next = words[i + 1];
    if (endsSentence(cur.text) || breaksOff(cur.text) || next.speaker !== cur.speaker || next.start - cur.end >= HARD_PAUSE_SEC) break;
    i++;
  }
  return i;
}

interface Match { aFrom: number; aTo: number; bFrom: number; bTo: number; similarity: number; cue?: Cue; mark: boolean; reason: RetakeReason; confidence: 'high' | 'medium' }

const exactPrefix = (a: string[], b: string[]): boolean => {
  if (b.length < a.length) return false;
  let miss = 0;
  for (let n = 0; n < a.length; n++) if (a[n] !== b[n]) miss++;
  return miss <= (a.length >= 6 ? 1 : 0) && a[a.length - 1] === b[a.length - 1];
};

/** Does the passage starting at token `i` come again at token `j`? */
function verify(c: Ctx, i: number, j: number, key: string): Match | null {
  const speaker = speakerOf(c, i);
  const cue = c.cues.find((q) => q.from > i && q.to < j);
  let aTo = (cue ? cue.from : j) - 1;
  // "Okay, sorry," before a cue or a restart is not part of the attempt.
  while (aTo > i && INTERJECTION.test(c.toks[aTo].t)) aTo--;
  const a = textRun(c, i, aTo, speaker).text;
  if (a.length < MIN_ATTEMPT_TOKENS || a.length > MAX_ATTEMPT_TOKENS) return null;
  if (otherWordsBetween(c, c.toks[i].w, c.toks[j].w, speaker) > MAX_OTHER_WORDS) return null;
  const lastA = c.words[c.toks[aTo].w];
  const complete = endsSentence(lastA.text) && !breaksOff(lastA.text);
  const restartAt = timeOf(c, j);
  const mark = c.marks.some((m) => m >= restartAt - MARK_BEFORE_SEC && m <= restartAt + MARK_AFTER_SEC);
  const b = textRun(c, j, Math.min(c.toks.length - 1, j + Math.ceil(a.length * 1.25) + 4), speaker);
  const { same, used } = alignment(a, b.text);
  const similarity = same / a.length;
  const bTo = phraseEnd(c.words, c.toks[b.at[Math.max(0, used - 1)] ?? j].w);
  const base = { aFrom: c.toks[i].w, aTo: c.toks[aTo].w, bFrom: c.toks[j].w, bTo, similarity, cue, mark };
  if (cue || mark) return similarity >= SAME_SHARE_HINTED ? { ...base, reason: cue ? 'cue' : 'mark', confidence: 'high' } : null;
  if (complete) {
    const pause = restartAt - lastA.end;
    if (a.length < REPEAT_MIN_TOKENS || similarity < REPEAT_SHARE || pause < REPEAT_PAUSE_SEC || refrain(c, key, restartAt)) return null;
    return { ...base, reason: 'repeat', confidence: 'medium' };
  }
  if (c.toks[j].kind === 1) return exactPrefix(a, b.text) ? { ...base, reason: 'restart', confidence: 'high' } : null;
  // A refrain repeats whole lines; an attempt that breaks off is a restart however often it comes.
  if (similarity < SAME_SHARE || (!breaksOff(lastA.text) && refrain(c, key, restartAt))) return null;
  return { ...base, reason: 'restart', confidence: similarity >= 0.75 ? 'high' : 'medium' };
}

const attemptOf = (words: ReadonlyArray<CleanupWord>, from: number, to: number): RetakeAttempt => {
  const last = words[to].text;
  return { from, to, start: words[from].start, end: words[to].end, complete: endsSentence(last) && !breaksOff(last) };
};

/** The last complete attempt, or the last one when none is complete. */
export function keeperOf(attempts: ReadonlyArray<Pick<RetakeAttempt, 'complete'>>): number {
  for (let k = attempts.length - 1; k >= 0; k--) if (attempts[k].complete) return k;
  return attempts.length - 1;
}

interface Building { group: RetakeGroup; lastStart: number }

function addMatch(c: Ctx, m: Match, open: Map<number, Building>, out: Building[]): void {
  const chained = open.get(m.aFrom);
  const later = attemptOf(c.words, m.bFrom, m.bTo);
  if (chained) {
    const g = chained.group;
    g.attempts[g.attempts.length - 1] = attemptOf(c.words, m.aFrom, m.aTo);
    g.attempts.push(later);
    g.similarity = Math.min(g.similarity, m.similarity);
    if (m.cue && !g.cue) g.cue = m.cue.text;
    if (m.confidence === 'high') g.confidence = 'high';
    open.delete(m.aFrom);
    open.set(m.bFrom, chained);
    return;
  }
  const group: RetakeGroup = {
    id: `rt-${m.aFrom}`, ...(c.words[m.aFrom].speaker ? { speaker: c.words[m.aFrom].speaker } : {}),
    attempts: [attemptOf(c.words, m.aFrom, m.aTo), later], keeper: 1, reason: m.reason, confidence: m.confidence,
    similarity: Math.round(m.similarity * 100) / 100, ...(m.cue ? { cue: m.cue.text } : {}),
  };
  const b = { group, lastStart: m.bFrom };
  open.set(m.bFrom, b);
  out.push(b);
}

/** Restarts found from repeated openings, earliest first. `claimed` marks every word inside an attempt. */
function restartGroups(c: Ctx, claimed: Uint8Array): RetakeGroup[] {
  const open = new Map<number, Building>();
  const out: Building[] = [];
  for (let j = 0; j < c.toks.length; j++) {
    if (c.toks[j].kind === 0 || claimed[c.toks[j].w]) continue;
    const key = keyAt(c, j);
    const list = key ? c.index.get(key) : undefined;
    if (!key || !list) continue;
    for (let n = list.indexOf(j) - 1; n >= 0; n--) {
      const i = list[n];
      if (timeOf(c, j) - timeOf(c, i) > c.window) break;
      const w = c.toks[i].w;
      if (claimed[w] && !open.has(w)) continue;
      const m = verify(c, i, j, key);
      if (!m) continue;
      addMatch(c, m, open, out);
      for (let x = m.aFrom; x <= m.bTo; x++) claimed[x] = 1;
      break;
    }
  }
  return out.map((b) => b.group);
}

/** A cue phrase no repeat was found around: the sentence before it and the one after, as two attempts. */
function cueGroups(c: Ctx, claimed: Uint8Array): RetakeGroup[] {
  const out: RetakeGroup[] = [];
  for (const q of c.cues) {
    const first = c.toks[q.from].w;
    const last = c.toks[q.to].w;
    if (claimed[first] || first === 0 || last + 1 >= c.words.length) continue;
    const speaker = c.words[first].speaker;
    // Back over "okay, sorry," to the sentence said before the cue.
    let e = first - 1;
    while (e > 0 && c.words[e].speaker === speaker && (INTERJECTION.test(norm(c.words[e].text)) || HESITATION.test(norm(c.words[e].text)))) e--;
    let a = e;
    while (a > 0 && e - a < CUE_SIDE_WORDS && c.words[a - 1].speaker === speaker && !endsSentence(c.words[a - 1].text) && !claimed[a - 1]) a--;
    const bFrom = last + 1;
    const bTo = Math.min(phraseEnd(c.words, bFrom), bFrom + CUE_SIDE_WORDS);
    if (c.words[a].speaker !== speaker || c.words[bFrom].speaker !== speaker || claimed[a] || e - a + 1 < MIN_ATTEMPT_TOKENS || bTo - bFrom + 1 < MIN_ATTEMPT_TOKENS) continue;
    const aWords = c.words.slice(a, e + 1).map((w) => norm(w.text)).filter((t) => t && !HESITATION.test(t));
    const bWords = c.words.slice(bFrom, bTo + 1).map((w) => norm(w.text)).filter((t) => t && !HESITATION.test(t));
    const attempts = [attemptOf(c.words, a, e), attemptOf(c.words, bFrom, bTo)];
    out.push({ id: `rt-${a}`, ...(speaker ? { speaker } : {}), attempts, keeper: keeperOf(attempts), reason: 'cue', confidence: 'medium', similarity: Math.round((inOrder(aWords, bWords) / Math.max(1, aWords.length)) * 100) / 100, cue: q.text });
    for (let x = a; x <= bTo; x++) claimed[x] = 1;
  }
  return out;
}

/** Every retake in a transcript, in order. `marks` are the take's K marks in seconds. */
export function findRetakeGroups(words: ReadonlyArray<CleanupWord>, opts: RetakeOptions = {}): RetakeGroup[] {
  const toks = tokensOf(words);
  const c: Ctx = { words, toks, cues: cuesOf(words, toks), marks: [...(opts.marks ?? [])], window: opts.windowSec ?? RETAKE_WINDOW_SEC, index: new Map() };
  c.index = buildIndex(c);
  const claimed = new Uint8Array(words.length);
  const groups = [...restartGroups(c, claimed), ...cueGroups(c, claimed)];
  for (const g of groups) g.keeper = keeperOf(g.attempts);
  return groups.sort((x, y) => x.attempts[0].start - y.attempts[0].start);
}
