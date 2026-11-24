/**
 * Finding what an editor may want to clean up in a take: filler words,
 * stuttered repeats and long silences. Pure (no I/O) so it can be checked on
 * its own; services/editCleanup.ts feeds it the transcript and the cached
 * waveform peaks. Everything found is a SUGGESTION: the editor shows each one
 * for review and removes it as an ordinary, restorable cut.
 *
 * Careful by design (the top complaint about automatic clean-up is that it
 * removes real words): a word that can carry meaning ("like", "you know",
 * "I mean") is flagged only when the speaker set it apart with pauses or
 * commas, and a word that is all somebody said is never flagged.
 * English only: other languages get silences but no fillers (see FILLER_LANGS).
 */

export interface CleanupWord { start: number; end: number; text: string; speaker?: string }
export interface Filler { id: string; kind: 'filler' | 'repeat' | 'retake'; text: string; start: number; end: number; speaker?: string; wordIndex: number; wordCount: number }
export interface Silence { id: string; start: number; end: number; cutStart: number; cutEnd: number }

export const FILLER_LANGS = /^en\b/i;
export const DEFAULT_MIN_SILENCE = 1.2;
export const DEFAULT_KEEP = 0.4;

/** Sounds that are never words: um, uh, er, ah, hmm and their spellings. */
const HESITATION = /^(u+h+m*|u+m+|e+r+m*|a+h+|h+m+|m+h*m+)$/;
/** Said twice on purpose often enough that a repeat is not a stutter. */
const MEANT_TWICE = new Set(['very', 'really', 'so', 'no', 'yeah', 'yes', 'yep', 'ok', 'okay', 'bye', 'had', 'that', 'ha', 'blah', 'far', 'never', 'please', 'wait', 'hey', 'well', 'many', 'much', 'more', 'long', 'big', 'now', 'there', 'go', 'come', 'right', 'sure', 'fine', 'thank', 'thanks', 'you', 'oh', 'wow', 'do', 'is', 'knock', 'tut', 'night', 'bang', 'again', 'on', 'in', 'out', 'her', 'up']);
const PHRASES: Array<{ words: string[]; hedge?: boolean }> = [
  { words: ['you', 'know'] },
  { words: ['i', 'mean'] },
  { words: ['sort', 'of'], hedge: true },
  { words: ['kind', 'of'], hedge: true },
];

/** A pause this long sets a word apart the way a comma does. */
const APART_SEC = 0.25;
/** A pause this long (or another speaker) ends a turn. */
const TURN_SEC = 1;
/** Repeats further apart than this are two starts, not a stutter. */
const REPEAT_GAP_SEC = 0.8;
/** Short words people stutter on; only these count as a repeat across a comma ("I, I think"), where "to it, it would" must not. */
const STUTTERED = new Set(['i', 'the', 'a', 'an', 'and', 'but', 'to', 'we', 'he', 'she', 'they', 'of', 'in', 'my', 'if', 'was', "it's", "i'm", 'what', 'when', 'because', 'or', 'for', 'with', 'this']);

const norm = (text: string) => text.toLowerCase().replace(/[‘’]/g, "'").replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '');
const endsClause = (text: string) => /[,;:.!?—–-]["')\]]*$/.test(text.trim()) || /\.\.\.$|…$/.test(text.trim());
const endsSentence = (text: string) => /[.!?…]["')\]]*$/.test(text.trim());

interface Ctx { words: ReadonlyArray<CleanupWord>; plain: string[] }

const sameTurn = (c: Ctx, a: number, b: number) => c.words[a].speaker === c.words[b].speaker && c.words[b].start - c.words[a].end < TURN_SEC - 0.001;
/** Nothing, another speaker, a comma or a pause comes before word `i`. */
function apartBefore(c: Ctx, i: number): boolean {
  if (i === 0) return true;
  const prev = c.words[i - 1];
  return prev.speaker !== c.words[i].speaker || endsClause(prev.text) || c.words[i].start - prev.end >= APART_SEC;
}
/** A comma (or stronger), another speaker, a pause or nothing comes after word `i`. */
function apartAfter(c: Ctx, i: number): boolean {
  if (endsClause(c.words[i].text) || i === c.words.length - 1) return true;
  const next = c.words[i + 1];
  return next.speaker !== c.words[i].speaker || next.start - c.words[i].end >= APART_SEC;
}
/** Words `a..b` are all of what the speaker said there. */
function wholeTurn(c: Ctx, a: number, b: number): boolean {
  return (a === 0 || !sameTurn(c, a - 1, a)) && (b === c.words.length - 1 || !sameTurn(c, b, b + 1));
}

function fillerAt(c: Ctx, i: number, hedges: boolean): number {
  if (HESITATION.test(c.plain[i])) return 1;
  for (const p of PHRASES) {
    if (p.hedge && !hedges) continue;
    const last = i + p.words.length - 1;
    if (last >= c.words.length || !p.words.every((w, k) => c.plain[i + k] === w && c.words[i + k].speaker === c.words[i].speaker)) continue;
    // A hedge ("it is kind of a mess") runs on into the sentence; the others must be set apart on both sides.
    if (p.hedge ? !endsClause(c.words[last].text) : apartBefore(c, i) && apartAfter(c, last)) return p.words.length;
  }
  // "like" as a filler is set apart on BOTH sides ("it was, like, huge"); everywhere else it is a real word.
  if (c.plain[i] === 'like' && i > 0 && apartBefore(c, i) && apartAfter(c, i) && !endsSentence(c.words[i].text) && !endsSentence(c.words[i - 1].text)) return 1;
  return 0;
}

/** The earlier copy of a word said twice in a row ("the the", each extra "I" of "I I I"). */
function repeatAt(c: Ctx, i: number): boolean {
  const next = i + 1;
  if (next >= c.words.length || !c.plain[i] || c.plain[i] !== c.plain[next]) return false;
  if (c.words[i].speaker !== c.words[next].speaker || c.words[next].start - c.words[i].end > REPEAT_GAP_SEC) return false;
  if (MEANT_TWICE.has(c.plain[i]) || /^\d/.test(c.plain[i]) || endsSentence(c.words[i].text)) return false;
  if (endsClause(c.words[i].text) && !STUTTERED.has(c.plain[i])) return false;
  return true;
}

/** Filler words and stuttered repeats, in order. `hedges` also flags "sort of" / "kind of". */
export function findFillers(words: ReadonlyArray<CleanupWord>, opts: { hedges?: boolean } = {}): Filler[] {
  const c: Ctx = { words, plain: words.map((w) => norm(w.text)) };
  const out: Filler[] = [];
  for (let i = 0; i < words.length; i++) {
    const count = fillerAt(c, i, opts.hedges === true);
    const kind = count > 0 ? 'filler' : repeatAt(c, i) ? 'repeat' : null;
    if (!kind) continue;
    const last = i + Math.max(1, count) - 1;
    if (wholeTurn(c, i, last) || words[last].end <= words[i].start) continue;
    out.push({
      id: `${kind === 'filler' ? 'f' : 'r'}-${i}`, kind, text: words.slice(i, last + 1).map((w) => w.text.trim()).join(' '),
      start: words[i].start, end: words[last].end, ...(words[i].speaker ? { speaker: words[i].speaker } : {}), wordIndex: i, wordCount: last - i + 1,
    });
    i = last;
  }
  return out;
}

/** Peaks per second in the arrays given to `findSilences` (utils/peaks.ts BASE_PER). */
export const PEAKS_PER_SEC = 100;
/** Frames of sound this short inside a quiet stretch are a click, not speech. */
const CLICK_FRAMES = 2;
/**
 * A quiet stretch starts this long after the sound drops and ends this long
 * before it rises. The cached peaks come from sound decoded at 8 kHz, which
 * hardly sees "s" and "f" sounds; measured against the full-rate audio of real
 * takes, those word tails sat within 0.1 s of where the peaks went quiet.
 */
const GUARD_SEC = 0.1;

/** Quiet is under twice the track's noise floor (about 6 dB over it)... */
const FLOOR_TIMES = 2;
/** ...and never under 3% of its speech level (30 dB down), so a spotless track still has a line. */
const SPEECH_SHARE = 0.03;

/**
 * The level under which one track counts as quiet, on the 0..255 peak scale.
 * Taken from the track itself: its noise floor (the quiet tenth of the take)
 * and its speech level (the loud twentieth), so a hissy guest and a clean
 * studio mic each get their own line. A track with no sound at all is quiet
 * throughout (returns 255).
 */
export function quietLevel(peaks: Uint8Array): number {
  if (peaks.length === 0) return 255;
  const hist = new Uint32Array(256);
  for (let i = 0; i < peaks.length; i++) hist[peaks[i]]++;
  const at = (share: number) => {
    let seen = 0;
    for (let v = 0; v < 256; v++) { seen += hist[v]; if (seen >= peaks.length * share) return v; }
    return 255;
  };
  const floor = at(0.1);
  const speech = at(0.95);
  if (speech <= 3) return 255;
  const level = Math.max(floor * FLOOR_TIMES + 1, speech * SPEECH_SHARE);
  return Math.max(2, Math.min(level, speech * 0.5));
}

/** Marks every 10 ms frame where this track is NOT quiet into `loud` (clicks of a frame or two are left out). */
function markLoud(peaks: Uint8Array, level: number, loud: Uint8Array): void {
  let run = 0;
  for (let i = 0; i <= peaks.length; i++) {
    if (i < peaks.length && peaks[i] > level) { run++; continue; }
    if (run > CLICK_FRAMES || (run > 0 && (i - run === 0 || i === peaks.length))) for (let k = i - run; k < i && k < loud.length; k++) loud[k] = 1;
    run = 0;
  }
}

export interface SilenceOptions { minSilence?: number; keep?: number; duration: number }

/** A word needs this much sound inside its own time to count as heard. */
const HEARD_FRAMES = 3;

function heard(w: CleanupWord, loud: Uint8Array): boolean {
  let n = 0;
  for (let k = Math.max(0, Math.floor(w.start * PEAKS_PER_SEC)); k < loud.length && k < Math.ceil(w.end * PEAKS_PER_SEC); k++) if (loud[k] && ++n >= HEARD_FRAMES) return true;
  return false;
}

/**
 * Takes out of a quiet stretch every word the waveform did not hear (soft
 * speech under the quiet line still counts as speech: the transcript is the
 * second opinion). A word that IS heard elsewhere in its own time keeps only
 * that sound: speech-to-text stretches a word's end across the pause that
 * follows it (measured on real takes: "example," timed 1.9 s long), and that
 * stretched part is the silence being looked for.
 */
function clearOfWords(words: ReadonlyArray<CleanupWord>, from: number, to: number, firstWord: number, loud: Uint8Array): Array<[number, number]> {
  const out: Array<[number, number]> = [];
  let at = from;
  for (let i = firstWord; i < words.length && words[i].start < to; i++) {
    const w = words[i];
    if (w.end <= at || w.end <= w.start || heard(w, loud)) continue;
    if (w.start > at) out.push([at, w.start]);
    at = Math.max(at, w.end);
  }
  if (to > at) out.push([at, to]);
  return out;
}

const round3 = (n: number) => Math.round(n * 1000) / 1000;

/**
 * Stretches where EVERY track is quiet and no transcript word is being said
 * (see `clearOfWords` for how a word counts), at least `minSilence` long. `cutStart..cutEnd` is what to remove so that
 * `keep` seconds of pause stay, half on each side (none is kept at the very
 * start or end of the take, where there is nothing to pause between).
 * One pass over the peaks: a two-hour take with four people is under 3
 * million bytes.
 */
export function findSilences(tracks: ReadonlyArray<Uint8Array>, words: ReadonlyArray<CleanupWord>, opts: SilenceOptions): Silence[] {
  const minSilence = Math.max(0.2, opts.minSilence ?? DEFAULT_MIN_SILENCE);
  const keep = Math.max(0, opts.keep ?? DEFAULT_KEEP);
  const frames = Math.max(0, Math.round(opts.duration * PEAKS_PER_SEC));
  if (tracks.length === 0 || frames === 0) return [];
  const loud = new Uint8Array(frames);
  for (const peaks of tracks) {
    const level = quietLevel(peaks);
    if (level < 255) markLoud(peaks, level, loud);
  }
  const out: Silence[] = [];
  let firstWord = 0;
  let runStart = -1;
  for (let i = 0; i <= frames; i++) {
    if (i < frames && !loud[i]) { if (runStart < 0) runStart = i; continue; }
    if (runStart >= 0) {
      const from = runStart === 0 ? 0 : runStart / PEAKS_PER_SEC + GUARD_SEC;
      const to = i === frames ? opts.duration : i / PEAKS_PER_SEC - GUARD_SEC;
      while (firstWord < words.length && words[firstWord].end <= from) firstWord++;
      for (const [a, b] of clearOfWords(words, from, to, firstWord, loud)) {
        if (b - a < minSilence) continue;
        const cutStart = a <= 0.01 ? 0 : a + keep / 2;
        const cutEnd = b >= opts.duration - 0.01 ? opts.duration : b - keep / 2;
        if (cutEnd - cutStart < 0.05) continue;
        out.push({ id: `s-${Math.round(a * 1000)}`, start: round3(a), end: round3(b), cutStart: round3(cutStart), cutEnd: round3(cutEnd) });
      }
    }
    runStart = -1;
  }
  return out;
}
