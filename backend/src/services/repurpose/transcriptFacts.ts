/**
 * What the repurpose drafts need from a transcript without any AI: its
 * sentences with start times, the few sentences that best sum it up (a
 * Luhn-style frequency score, kept in spoken order), the best sentence of a
 * time range, and the links people said out loud. Pure, so
 * __checks__/repurpose.check.ts runs it without a database.
 */

export interface TimedWord { start: number; text: string }
export interface Sentence { start: number; text: string; words: number }
export interface FoundLink { url: string; label: string; at: number }

const STOP = new Set(('a an and are as at be been but by can do does did for from had has have he her his i if in into is it its just '
  + 'like me my no not of on or our out so some than that the their them then there they this to too up us was we were what when '
  + 'which who will with would you your yeah okay ok um uh really very know think going get got one all about more also').split(' '));

const MIN_WORDS = 6;
const MAX_WORDS = 45;

/** Words joined into sentences on . ? ! (or every 45 words when speech-to-text left no stops). */
export function toSentences(words: readonly TimedWord[]): Sentence[] {
  const out: Sentence[] = [];
  let buf: string[] = [];
  let start = 0;
  const flush = () => {
    const text = buf.join(' ').replace(/\s+/g, ' ').trim();
    if (text) out.push({ start, text, words: buf.length });
    buf = [];
  };
  for (const w of words) {
    const t = w.text.trim();
    if (!t) continue;
    if (!buf.length) start = w.start;
    buf.push(t);
    if (/[.?!]["')\]]?$/.test(t) || buf.length >= MAX_WORDS) flush();
  }
  flush();
  return out;
}

const tokens = (s: string): string[] => s.toLowerCase().replace(/[^\p{L}\p{N}' ]+/gu, ' ').split(/\s+/).filter((w) => w.length > 2 && !STOP.has(w));

function frequencies(sentences: readonly Sentence[]): Map<string, number> {
  const freq = new Map<string, number>();
  for (const s of sentences) for (const w of tokens(s.text)) freq.set(w, (freq.get(w) ?? 0) + 1);
  return freq;
}

function score(s: Sentence, freq: Map<string, number>): number {
  if (s.words < MIN_WORDS) return 0;
  const ws = tokens(s.text);
  if (!ws.length) return 0;
  const sum = ws.reduce((n, w) => n + Math.log(1 + (freq.get(w) ?? 0)), 0);
  return sum / Math.sqrt(s.words);
}

/** The `count` best sentences, in the order they were said. */
export function keySentences(sentences: readonly Sentence[], count: number, freq = frequencies(sentences)): Sentence[] {
  const ranked = sentences.map((s, i) => ({ s, i, v: score(s, freq) })).filter((x) => x.v > 0).sort((a, b) => b.v - a.v);
  const seen = new Set<string>();
  const picked: Array<{ s: Sentence; i: number }> = [];
  for (const r of ranked) {
    const key = r.s.text.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    picked.push(r);
    if (picked.length >= count) break;
  }
  return picked.sort((a, b) => a.i - b.i).map((p) => p.s);
}

/** The best `count` sentences said between `from` and `to` seconds, scored against the whole take. */
export function sentencesIn(sentences: readonly Sentence[], from: number, to: number, count: number): Sentence[] {
  const freq = frequencies(sentences);
  return keySentences(sentences.filter((s) => s.start >= from && s.start < to), count, freq);
}

const TLDS = 'com|org|net|io|co|ai|dev|app|fm|tv|me|ly|gg|xyz|edu|gov|us|uk|in|de|so|news|blog|show|page|link|to';
const URL_RE = new RegExp(`(?<![@\\w.])(?:https?://)?(?:www\\.)?[a-z0-9][a-z0-9-]*(?:\\.[a-z0-9-]+)*\\.(?:${TLDS})\\b(?:/[^\\s,;"'()<>]*)?`, 'gi');
const SPOKEN_RE = new RegExp(`\\b([a-z0-9][a-z0-9-]{1,40}) dot (${TLDS})\\b(?: slash ([a-z0-9-]{1,40}))?`, 'gi');

function wordAt(offsets: readonly number[], index: number): number {
  let lo = 0;
  let hi = offsets.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (offsets[mid] <= index) lo = mid; else hi = mid - 1;
  }
  return lo;
}

function normalise(raw: string): { url: string; label: string } | null {
  const trimmed = raw.replace(/[.,!?:;]+$/, '');
  const label = trimmed.replace(/^https?:\/\//i, '').replace(/^www\./i, '').replace(/\/$/, '').toLowerCase();
  if (!label.includes('.') || /^\d+(\.\d+)+$/.test(label) || label.length > 200) return null;
  return { url: /^https?:\/\//i.test(trimmed) ? trimmed : `https://${label}`, label };
}

/** Links said or written in the transcript ("cue.fm/show", "example dot com"), first mention first, each once. */
export function extractLinks(words: readonly TimedWord[]): FoundLink[] {
  const offsets: number[] = [];
  let text = '';
  for (const w of words) { offsets.push(text.length); text += `${w.text.trim()} `; }
  const found = new Map<string, FoundLink>();
  const add = (raw: string, index: number) => {
    const n = normalise(raw);
    if (!n || found.has(n.label)) return;
    found.set(n.label, { ...n, at: words[wordAt(offsets, index)]?.start ?? 0 });
  };
  for (const m of text.matchAll(URL_RE)) add(m[0], m.index ?? 0);
  for (const m of text.matchAll(SPOKEN_RE)) add(`${m[1]}.${m[2]}${m[3] ? `/${m[3]}` : ''}`, m.index ?? 0);
  return [...found.values()].sort((a, b) => a.at - b.at).slice(0, 30);
}

const pad = (n: number): string => String(n).padStart(2, '0');

/** "4:05" or "1:02:03". */
export function stamp(sec: number, hours = sec >= 3600): string {
  const s = Math.max(0, Math.floor(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return hours ? `${h}:${pad(m)}:${pad(s % 60)}` : `${m}:${pad(s % 60)}`;
}

/** At most `max` characters, cut on a word with an ellipsis. */
export function fit(text: string, max: number): string {
  const t = text.trim();
  if (t.length <= max) return t;
  const cut = t.lastIndexOf(' ', max - 1);
  return `${t.slice(0, cut > max * 0.6 ? cut : max - 1).trimEnd()}…`;
}
