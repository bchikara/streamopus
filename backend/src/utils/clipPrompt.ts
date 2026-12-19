import { labelMoment, type LabelWord, type MomentLabel } from './momentLabels';

/**
 * The rule-based half of directed clipping ("find clips about pricing",
 * "funny moments"): what Cue does when AI search is not set up, and the
 * first sift before the AI reads anything. Honest about being simpler: it
 * matches the prompt's words, their forms (price, prices, priced), a small
 * table of related words (pricing -> cost, plan, subscription) and the kind
 * of moment asked for (funny -> laughter, debate -> people talking over each
 * other) over the transcript. Every match is a line a person can check by
 * reading it, which is the point (users distrust opaque scores).
 *
 * Pure: no I/O, so the checks pin it.
 */

const STOP = new Set([
  'a', 'about', 'all', 'an', 'and', 'any', 'are', 'around', 'at', 'be', 'best', 'bit', 'bits', 'by', 'can', 'clip', 'clips', 'discuss', 'discussing',
  'discussion', 'do', 'does', 'find', 'for', 'from', 'get', 'give', 'good', 'great', 'he', 'her', 'him', 'his', 'how', 'i', 'in', 'into', 'is', 'it', 'its',
  'just', 'me', 'mention', 'mentions', 'moment', 'moments', 'my', 'of', 'on', 'or', 'our', 'part', 'parts', 'please', 'segment', 'segments', 'she', 'show',
  'some', 'speak', 'speaks', 'talk', 'talking', 'talks', 'that', 'the', 'their', 'them', 'there', 'they', 'this', 'to', 'us', 'want', 'was', 'we', 'were',
  'what', 'when', 'where', 'which', 'who', 'with', 'you', 'your',
]);

/** The kinds of moment a prompt can ask for, and the words that ask for them. */
const INTENTS: ReadonlyArray<{ label: MomentLabel; words: readonly string[]; name: string }> = [
  { label: 'laugh', words: ['funny', 'fun', 'laugh', 'laughs', 'laughter', 'laughing', 'hilarious', 'joke', 'jokes', 'humor', 'humour', 'lol'], name: 'laughter' },
  { label: 'debate', words: ['debate', 'debates', 'argue', 'argument', 'arguments', 'disagree', 'disagreement', 'heated', 'pushback', 'clash'], name: 'a back-and-forth' },
  { label: 'qa', words: ['question', 'questions', 'q&a', 'qa', 'answer', 'answers', 'ask', 'asks', 'asked'], name: 'a question and its answer' },
  { label: 'story', words: ['story', 'stories', 'anecdote', 'anecdotes', 'remember', 'experience'], name: 'a story' },
  { label: 'advice', words: ['advice', 'tip', 'tips', 'how-to', 'howto', 'should', 'recommend', 'recommendation', 'lesson', 'lessons'], name: 'advice' },
  { label: 'hot-take', words: ['hot-take', 'controversial', 'opinion', 'opinions', 'unpopular', 'spicy', 'bold'], name: 'a hot take' },
  { label: 'insight', words: ['insight', 'insights', 'data', 'stats', 'statistics', 'numbers', 'learned', 'learning'], name: 'an insight' },
];

/** Related words, so "pricing" also finds "what does it cost". Both directions are looked up through the stems. */
const RELATED: ReadonlyArray<readonly string[]> = [
  ['price', 'pricing', 'cost', 'costs', 'pay', 'paid', 'charge', 'subscription', 'plan', 'plans', 'tier', 'dollar', 'dollars', 'cheap', 'expensive', 'discount', 'free', 'money', 'revenue', '$'],
  ['hire', 'hiring', 'recruit', 'recruiting', 'interview', 'candidate', 'team', 'employee', 'job'],
  ['market', 'marketing', 'audience', 'brand', 'ads', 'advertising', 'promotion', 'growth', 'funnel'],
  ['ai', 'artificial', 'model', 'models', 'gpt', 'llm', 'chatgpt', 'claude', 'machine', 'automation'],
  ['customer', 'customers', 'client', 'clients', 'user', 'users', 'buyer', 'buyers'],
  ['product', 'feature', 'features', 'launch', 'demo', 'roadmap', 'release'],
  ['fund', 'funding', 'raise', 'investor', 'investors', 'vc', 'round', 'valuation'],
  ['health', 'sleep', 'diet', 'exercise', 'fitness', 'workout', 'nutrition'],
  ['fail', 'failure', 'mistake', 'mistakes', 'wrong', 'regret'],
  ['win', 'success', 'growth', 'milestone', 'record'],
  ['code', 'coding', 'engineering', 'developer', 'developers', 'software', 'bug', 'bugs'],
  ['money', 'finance', 'invest', 'investing', 'stock', 'stocks', 'savings', 'budget'],
];

/** A light stem: enough to make price/prices/priced/pricing one word. */
export function stem(word: string): string {
  let w = word.toLowerCase().replace(/[^a-z0-9$&]/g, '');
  if (w.length > 5 && w.endsWith('ing')) w = w.slice(0, -3);
  else if (w.length > 4 && w.endsWith('ed')) w = w.slice(0, -2);
  else if (w.length > 4 && w.endsWith('ies')) w = `${w.slice(0, -3)}y`;
  else if (w.length > 3 && w.endsWith('es') && /(?:ss|x|ch|sh)es$/.test(w)) w = w.slice(0, -2);
  else if (w.length > 3 && w.endsWith('s') && !w.endsWith('ss')) w = w.slice(0, -1);
  if (w.length > 4 && w.endsWith('e')) w = w.slice(0, -1);
  return w;
}

export interface PromptPlan {
  /** The prompt as typed, trimmed. */
  raw: string;
  /** Stems the person typed (weighted fully). */
  asked: string[];
  /** Stems of related words (weighted half). */
  related: string[];
  /** Kinds of moment asked for. */
  intents: MomentLabel[];
}

const tokens = (s: string): string[] => s.toLowerCase().split(/[^a-z0-9$&'-]+/).map((t) => t.replace(/^'+|'+$/g, '')).filter(Boolean);

export function parsePrompt(prompt: string): PromptPlan {
  const raw = prompt.replace(/\s+/g, ' ').trim().slice(0, 200);
  // "hot take" is one idea; alone, "hot" and "take" mean other things.
  const words = tokens(raw.replace(/\bhot takes?\b/gi, 'hot-take'));
  const intents = INTENTS.filter((i) => words.some((w) => i.words.includes(w))).map((i) => i.label);
  const intentWords = new Set(INTENTS.filter((i) => intents.includes(i.label)).flatMap((i) => i.words));
  const asked = [...new Set(words.filter((w) => !STOP.has(w) && !intentWords.has(w) && w.length > 1).map(stem).filter((w) => w.length > 1))];
  const related = new Set<string>();
  for (const group of RELATED) {
    const stems = group.map(stem);
    if (stems.some((s) => asked.includes(s))) stems.forEach((s) => { if (!asked.includes(s)) related.add(s); });
  }
  return { raw, asked, related: [...related], intents };
}

export const isEmptyPlan = (p: PromptPlan): boolean => !p.asked.length && !p.intents.length;

export interface TimedWord extends LabelWord { confidence?: number }

/** A sentence of the take: its words, text and start. */
export interface Sentence { text: string; startSec: number; endSec: number; stems: string[] }

export function sentencesOf(words: ReadonlyArray<TimedWord>): Sentence[] {
  const out: Sentence[] = [];
  let cur: TimedWord[] = [];
  const flush = () => {
    if (!cur.length) return;
    const text = cur.map((w) => w.text.trim()).join(' ').replace(/\s+([,.!?;:])/g, '$1').trim();
    out.push({ text, startSec: cur[0].start, endSec: cur[cur.length - 1].end, stems: tokens(text).map(stem) });
    cur = [];
  };
  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    const gap = cur.length ? w.start - cur[cur.length - 1].end : 0;
    if (cur.length && (gap > 1.2 || (w.speaker && cur[0].speaker && w.speaker !== cur[0].speaker))) flush();
    cur.push(w);
    if (/[.!?]["')\]]*$/.test(w.text) || cur.length >= 40) flush();
  }
  flush();
  return out;
}

/** Sentences fully inside [start, end], by binary search over their starts (sentences ascend). */
export function sentencesWithin(sentences: ReadonlyArray<Sentence>, start: number, end: number): Sentence[] {
  let lo = 0;
  let hi = sentences.length;
  while (lo < hi) { const mid = (lo + hi) >> 1; if (sentences[mid].startSec < start) lo = mid + 1; else hi = mid; }
  const out: Sentence[] = [];
  for (let i = lo; i < sentences.length && sentences[i].startSec <= end; i++) if (sentences[i].endSec <= end) out.push(sentences[i]);
  return out;
}

export interface WindowMatch {
  /** 0-100: how much of the window is about the prompt. */
  relevance: number;
  /** The lines that matched, best first (at most 3). */
  lines: Array<{ text: string; atSec: number }>;
  /** The words that matched, as said. */
  terms: string[];
  /** The kind of moment found, in plain words ("laughter"), when asked for. */
  signals: string[];
}

function lineHits(sentence: Sentence, plan: PromptPlan): { score: number; hit: string[] } {
  const hit: string[] = [];
  let score = 0;
  for (const s of sentence.stems) {
    if (plan.asked.includes(s)) { score += 1; hit.push(s); } else if (plan.related.includes(s)) { score += 0.5; hit.push(s); }
  }
  return { score, hit };
}

/** The words as said whose stems matched (for the "matched" chips). */
function termsAsSaid(sentences: Sentence[], stems: Set<string>): string[] {
  const out = new Set<string>();
  for (const s of sentences) for (const t of tokens(s.text)) if (stems.has(stem(t)) && out.size < 6) out.add(t);
  return [...out];
}

/** How a window answers the prompt; null when it does not (no word and no asked-for kind of moment). */
export function matchWindow(plan: PromptPlan, words: ReadonlyArray<TimedWord>, sentences: ReadonlyArray<Sentence>, av?: Partial<Record<string, number>>): WindowMatch | null {
  if (!words.length) return null;
  const start = words[0].start;
  const end = words[words.length - 1].end;
  const inside = sentencesWithin(sentences, start - 0.01, end + 0.01);
  const scored = inside.map((s) => ({ s, ...lineHits(s, plan) })).filter((x) => x.score > 0);
  const wordScore = scored.reduce((n, x) => n + x.score, 0);
  const label = plan.intents.length ? labelMoment({ words, av }) : null;
  const intentHit = label && plan.intents.includes(label.label) ? label : null;
  if (!scored.length && !intentHit) return null;
  if (plan.asked.length && !scored.length && !intentHit) return null;
  const minutes = Math.max(0.25, (end - start) / 60);
  const distinct = new Set(scored.flatMap((x) => x.hit)).size;
  const fromWords = scored.length ? Math.min(70, 25 + (wordScore / minutes) * 6 + distinct * 6) : 0;
  const fromIntent = intentHit ? Math.min(60, 30 + intentHit.strength * 6) : 0;
  const relevance = Math.round(Math.min(100, fromWords + fromIntent));
  const lines = scored.sort((a, b) => b.score - a.score || a.s.startSec - b.s.startSec).slice(0, 3).map((x) => ({ text: x.s.text, atSec: x.s.startSec }));
  const signals = intentHit ? [INTENTS.find((i) => i.label === intentHit.label)?.name ?? intentHit.label, intentHit.reason] : [];
  return { relevance, lines, terms: termsAsSaid(scored.map((x) => x.s), new Set(scored.flatMap((x) => x.hit))), signals: [...new Set(signals)] };
}
