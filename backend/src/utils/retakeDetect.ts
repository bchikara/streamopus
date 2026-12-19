import type { CleanupWord, Filler } from './cleanupDetect';

/**
 * Retakes: a sentence started, dropped and said again ("So the main thing
 * is, so the main thing we learned is speed"). The earlier attempt is
 * suggested for removal and the last one kept, as Descript's "Remove
 * retakes" does. Pure; checked by utils/__checks__/cleanup-detect.check.ts.
 *
 * Careful by design: only the same speaker, only when the attempts follow
 * each other within RETAKE_GAP_SEC, only when the earlier one is short
 * (a false start, not a paragraph) and begins with the same words as the
 * later one. A sentence said twice on purpose ("Never again. Never again.")
 * has a full stop and nothing more after it: kept.
 *
 * Also here: `dropCrosstalk`, which keeps a clean-up cut out of anybody
 * else's speech.
 */

/** The earlier attempt and the later one start within this many seconds of each other's ends. */
const RETAKE_GAP_SEC = 8;
/** A pause this long ends an attempt. */
const BREAK_SEC = 0.7;
/** The earlier attempt is 3 to this many words. */
const MAX_ATTEMPT_WORDS = 25;
/** It begins with at least this many of the later attempt's words... */
const SAME_START = 3;
/** ...and this share of its words come again, in order, near the start of the later one. */
const SAME_SHARE = 0.6;

const norm = (text: string) => text.toLowerCase().replace(/[‘’]/g, "'").replace(/^[^\p{L}\p{N}']+|[^\p{L}\p{N}']+$/gu, '');
const endsSentence = (text: string) => /[.!?…]["')\]]*$/.test(text.trim());
const breaksOff = (text: string) => /[—–-]["')\]]*$|\.\.\.$|…$/.test(text.trim());

interface Phrase { from: number; to: number }

/** The transcript in attempts: broken at a sentence end, a break-off dash, a pause, or another speaker. */
function phrases(words: ReadonlyArray<CleanupWord>): Phrase[] {
  const out: Phrase[] = [];
  let from = 0;
  for (let i = 0; i < words.length; i++) {
    const next = words[i + 1];
    const end = !next || next.speaker !== words[i].speaker || next.start - words[i].end >= BREAK_SEC || endsSentence(words[i].text) || breaksOff(words[i].text);
    if (end) { out.push({ from, to: i }); from = i + 1; }
  }
  return out;
}

/** How many of `a`'s words appear in `b`, in order (longest common subsequence). */
function inOrder(a: string[], b: string[]): number {
  const row = new Array<number>(b.length + 1).fill(0);
  for (let i = 1; i <= a.length; i++) {
    let diag = 0;
    for (let j = 1; j <= b.length; j++) {
      const keep = row[j];
      row[j] = a[i - 1] === b[j - 1] ? diag + 1 : Math.max(row[j], row[j - 1]);
      diag = keep;
    }
  }
  return row[b.length];
}

function isRetake(words: ReadonlyArray<CleanupWord>, plain: string[], a: Phrase, b: Phrase): boolean {
  const len = a.to - a.from + 1;
  if (len < SAME_START || len > MAX_ATTEMPT_WORDS) return false;
  if (words[a.from].speaker !== words[b.from].speaker || words[b.from].start - words[a.to].end > RETAKE_GAP_SEC) return false;
  // Said twice on purpose: the earlier one is a whole sentence and the later one adds nothing.
  if (endsSentence(words[a.to].text) && b.to - b.from + 1 <= len) return false;
  for (let k = 0; k < SAME_START; k++) if (!plain[a.from + k] || plain[a.from + k] !== plain[b.from + k]) return false;
  const mine = plain.slice(a.from, a.to + 1);
  const theirs = plain.slice(b.from, Math.min(b.to + 1, b.from + len + 4));
  return inOrder(mine, theirs) >= Math.ceil(SAME_SHARE * len);
}

/** Earlier attempts of a sentence said again right after, as suggestions (kind 'retake'). */
export function findRetakes(words: ReadonlyArray<CleanupWord>): Filler[] {
  const plain = words.map((w) => norm(w.text));
  const all = phrases(words);
  // From the end, so an attempt followed by another dropped attempt is compared with the one that was kept too.
  const dropped = new Array<boolean>(all.length).fill(false);
  for (let p = all.length - 2; p >= 0; p--) {
    dropped[p] = isRetake(words, plain, all[p], all[p + 1]) || (dropped[p + 1] && p + 2 < all.length && isRetake(words, plain, all[p], all[p + 2]));
  }
  const out: Filler[] = [];
  all.forEach((a, p) => {
    if (!dropped[p]) return;
    out.push({
      id: `t-${a.from}`, kind: 'retake', text: words.slice(a.from, a.to + 1).map((w) => w.text.trim()).join(' '),
      start: words[a.from].start, end: words[a.to].end, ...(words[a.from].speaker ? { speaker: words[a.from].speaker } : {}), wordIndex: a.from, wordCount: a.to - a.from + 1,
    });
  });
  return out;
}

/** Overlap smaller than this is timing noise, not two people talking. */
const OVERLAP_SEC = 0.02;

/**
 * Leaves out every suggestion that would cut into somebody else's words:
 * removing a filler is a cut through EVERY track, so a filler said while
 * another person talks would clip them. Words with no speaker label are
 * taken to be the same person.
 */
export function dropCrosstalk<T extends Pick<Filler, 'start' | 'end' | 'speaker' | 'wordIndex' | 'wordCount'>>(items: ReadonlyArray<T>, words: ReadonlyArray<CleanupWord>): T[] {
  return items.filter((f) => {
    for (let i = 0; i < words.length; i++) {
      const w = words[i];
      if (i >= f.wordIndex && i < f.wordIndex + f.wordCount) continue;
      if (!w.speaker || !f.speaker || w.speaker === f.speaker) continue;
      if (Math.min(w.end, f.end) - Math.max(w.start, f.start) > OVERLAP_SEC) return false;
    }
    return true;
  });
}
