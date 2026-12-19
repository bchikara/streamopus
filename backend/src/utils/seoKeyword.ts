import { focusKeyword, wordsOf, type SeoCopy } from './seoRules';

/**
 * The focus keyword for SEO "Fix it" when the person named none, read from
 * the copy AND the recording's transcript. The copy-only rule (seoRules.ts
 * focusKeyword) picked "marcus" for a coffee-pricing episode: a guest's name
 * is not what people search for. Here topic nouns win: words the recording
 * says often (term frequency), minus stop words, filler and names (words the
 * transcript capitalises mid-sentence or uses as speaker labels), favoured
 * when the copy uses them too; a two-word phrase the recording repeats
 * ("budget microphones") beats either word alone. Pure.
 */

const STOP = new Set(('a an the and or but of to in on at for with from by is are was were be been being it its this that these those you your yours we our us i me my mine '
  + 'he him she they them his her their what how why when where who which do does did done doing not no yes so if as about into over than then just very can cannot '
  + 'will would should could more most some any all one two three new get gets got make makes made like episode part video clip full also there here because '
  + 'um uh oh okay ok yeah yep nope really thing things people know think thought going gonna wanna actually basically honestly literally right well kind sort '
  + 'lot lots today stuff time times way ways guys everyone everybody someone something anything nothing every much many little bit pretty maybe probably '
  + 'say says said saying tell told talk talking look looking want wanted need needed come came take took give gave keep kept back still even only ever never '
  + 'first last next other another same thanks thank welcome hello hi hey chat show listen listening watch watching start started end ended let lets '
  + 'good great nice cool best better bad mean means sure whole again around after before through while since until each both own off down out up now '
  + 'week weeks year years day days minute minutes second seconds percent hundred thousand being doing having have has had am isn aren wasn don didn doesn '
  + 'cheers brilliant awesome amazing change changed sent lost long number half month months bit got get let put set did had has was use used new old big lot').split(/\s+/));

const MIN_LEN = 3;
const content = (w: string): boolean => w.length >= MIN_LEN && !STOP.has(w) && !/^\d+$/.test(w);

/** Words the transcript treats as names: speaker labels, and words capitalised where a sentence did not just start. */
export function namesIn(transcript: string): Set<string> {
  const names = new Set<string>();
  for (const m of transcript.matchAll(/(?:^|\n|[.!?]\s+)([A-Z][\p{L}'-]+):/gu)) names.add(m[1].toLowerCase());
  const caps = new Map<string, number>();
  const lower = new Map<string, number>();
  for (const m of transcript.matchAll(/(?<![.!?:]\s)(?<!^)\b([\p{L}][\p{L}'-]*)/gmu)) {
    const w = m[1];
    const k = w.toLowerCase();
    if (/^\p{Lu}/u.test(w) && w !== 'I') caps.set(k, (caps.get(k) ?? 0) + 1);
    else lower.set(k, (lower.get(k) ?? 0) + 1);
  }
  for (const [k, n] of caps) if (n >= 1 && n > (lower.get(k) ?? 0) * 2) names.add(k);
  return names;
}

const stem = (w: string): string => (w.length > 3 && w.endsWith('s') && !w.endsWith('ss') ? w.slice(0, -1) : w);

/** Content words and repeated two-word phrases of the transcript with their counts (plural and singular counted together). */
export function topicTerms(transcript: string, names: Set<string>): Map<string, number> {
  const words = wordsOf(transcript);
  const counts = new Map<string, number>();
  const form = new Map<string, Map<string, number>>();
  const ok = (w: string) => content(w) && !names.has(w) && !names.has(stem(w));
  for (const w of words) {
    if (!ok(w)) continue;
    const s = stem(w);
    counts.set(s, (counts.get(s) ?? 0) + 1);
    const f = form.get(s) ?? new Map<string, number>();
    f.set(w, (f.get(w) ?? 0) + 1);
    form.set(s, f);
  }
  const out = new Map<string, number>();
  const surface = (s: string) => [...(form.get(s) ?? new Map([[s, 1]]))].sort((a, b) => b[1] - a[1])[0][0];
  for (const [s, n] of counts) out.set(surface(s), n);
  const pairs = new Map<string, number>();
  for (let i = 0; i + 1 < words.length; i++) if (ok(words[i]) && ok(words[i + 1])) pairs.set(`${words[i]} ${words[i + 1]}`, (pairs.get(`${words[i]} ${words[i + 1]}`) ?? 0) + 1);
  for (const [p, n] of pairs) if (n >= 2) out.set(p, n * 1.5);
  return out;
}

/** What the keyword is read from: the transcript and, when known, the recording's own name. */
export interface KeywordSource { transcript: string; title?: string }

/** Verb forms ("keeping", "tested") say less about a topic than nouns. */
const verbish = (term: string): boolean => term.split(' ').every((w) => /(ing|ed)$/.test(w) && w.length > 5);

/**
 * The keyword: the one asked for; with a transcript the best topic term
 * (count, x3 when the copy says it, x2 when the recording's name does,
 * halved for verb forms, names never); else the copy-only rule.
 */
export function topicKeyword(c: Pick<SeoCopy, 'keyword' | 'tags' | 'title' | 'description'>, src: KeywordSource = { transcript: '' }): string {
  if (c.keyword.trim() || !src.transcript.trim()) return focusKeyword(c);
  const names = namesIn(src.transcript);
  const terms = topicTerms(`${src.title ?? ''}\n${src.transcript}`, names);
  const bag = (s: string) => new Set(wordsOf(s).flatMap((w) => [w, stem(w)]));
  const copy = bag([c.title, c.description, c.tags.join(' ')].join(' '));
  const title = bag(src.title ?? '');
  const has = (set: Set<string>, term: string) => term.split(' ').every((p) => set.has(p) || set.has(stem(p)));
  let best = '';
  let bestScore = 0;
  for (const [term, n] of terms) {
    const score = n * (has(copy, term) ? 3 : 1) * (has(title, term) ? 2 : 1) * (verbish(term) ? 0.5 : 1);
    if (score > bestScore) { best = term; bestScore = score; }
  }
  return best || focusKeyword(c);
}

/** The recording's most said topic terms, for the "Fix it" prompt (true search words it may use). */
export function topTerms(transcript: string, n = 8): string[] {
  const terms = topicTerms(transcript, namesIn(transcript));
  for (const [t, v] of terms) if (verbish(t)) terms.set(t, v / 2);
  return [...terms].sort((a, b) => b[1] - a[1]).slice(0, n).map(([t]) => t);
}
