/**
 * Hard rule checks for the AI quality eval: things a creator would reject on
 * sight and a script can see without a judge. Each returns a list of
 * RuleResult; a type's rule score is the share that pass.
 */

export interface RuleResult { rule: string; ok: boolean; detail?: string }

/** Words and phrases that read as machine-written filler or hype to creators. */
export const SLOP = [
  'delve', 'unlock', 'game-changer', 'game changer', 'dive into', 'deep dive', 'diving into', "in today's", 'fast-paced', 'buckle up',
  'elevate', 'unleash', 'supercharge', 'revolutioni', 'embark', 'tapestry', 'testament to', "let's dive", 'look no further',
  "you won't believe", 'mind-blowing', 'jaw-dropping', 'must-watch', 'ultimate guide', 'seamless', 'navigate the', 'landscape of',
  'realm', 'harness the', 'empower', 'transformative', 'masterclass', 'secret sauce', 'skyrocket', 'level up your', 'here\'s the thing',
  'the truth about', 'nobody tells you', 'changed everything', 'hard truth', 'a must', 'crucial',
];

/** Hashtags that only chase the algorithm and say nothing about the video. */
const EMPTY_TAGS = new Set(['#fyp', '#foryou', '#foryoupage', '#viral', '#trending', '#explore', '#explorepage', '#reels', '#tiktok', '#youtube', '#shorts', '#video', '#content', '#motivation']);

const EMOJI = /\p{Extended_Pictographic}/u;
const NUMBER = /\d+(?:[.,]\d+)?/g;
const TIMESTAMP = /\b\d{1,2}:\d{2}\b/;
const URL = /(https?:\/\/|www\.|\b[\w-]+\.(com|io|ly|net|org|co)\b)/i;
const HASHTAG = /(^|\s)#[\p{L}\p{N}_]+/gu;

export const lower = (s: string): string => s.toLowerCase().replace(/[’]/g, "'");

export function slopFound(text: string): string[] {
  const t = lower(text);
  return SLOP.filter((w) => t.includes(w));
}

/** Numbers said in the output that the source never says (a common invented-fact tell). */
export function inventedNumbers(text: string, source: string): string[] {
  const have = new Set((source.match(NUMBER) ?? []).map((n) => n.replace(',', '.')));
  return [...new Set((text.match(NUMBER) ?? []).map((n) => n.replace(',', '.')))].filter((n) => !have.has(n));
}

export const hashtagsIn = (text: string): string[] => (text.match(HASHTAG) ?? []).map((h) => h.trim().toLowerCase());

/** The rules every piece of creator copy must pass: no slop, no emoji, no invented numbers, no timestamps or links. */
export function commonRules(name: string, text: string, source: string, opts: { emojiOk?: boolean; linksOk?: boolean } = {}): RuleResult[] {
  const slop = slopFound(text);
  const nums = inventedNumbers(text, source);
  const out: RuleResult[] = [
    { rule: `${name}: no AI slop`, ok: slop.length === 0, detail: slop.join(', ') },
    { rule: `${name}: no invented numbers`, ok: nums.length === 0, detail: nums.join(', ') },
    { rule: `${name}: no timestamps`, ok: !TIMESTAMP.test(text) },
  ];
  if (!opts.emojiOk) out.push({ rule: `${name}: no emoji`, ok: !EMOJI.test(text) });
  if (!opts.linksOk) out.push({ rule: `${name}: no links`, ok: !URL.test(text) });
  return out;
}

export function lengthRule(name: string, text: string, min: number, max: number): RuleResult {
  const n = [...text].length;
  return { rule: `${name}: ${min}-${max} chars`, ok: n >= min && n <= max, detail: `${n}` };
}

export function noHashtags(name: string, text: string): RuleResult {
  const tags = hashtagsIn(text);
  return { rule: `${name}: no hashtags in text`, ok: tags.length === 0, detail: tags.join(' ') };
}

export function hashtagRule(name: string, tags: string[], min: number, max: number): RuleResult[] {
  const bad = tags.filter((t) => !/^#[\p{L}\p{N}_]+$/u.test(t));
  const empty = tags.filter((t) => EMPTY_TAGS.has(t.toLowerCase()));
  return [
    { rule: `${name}: ${min}-${max} hashtags, well formed`, ok: tags.length >= min && tags.length <= max && bad.length === 0, detail: tags.join(' ') },
    { rule: `${name}: no empty algorithm hashtags`, ok: empty.length === 0, detail: empty.join(' ') },
  ];
}

export const ruleScore = (rules: RuleResult[]): number => (rules.length ? rules.filter((r) => r.ok).length / rules.length : 0);
