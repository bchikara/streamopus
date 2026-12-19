import type { EngageCategory } from '../../models/EngageComment';
import { looksLikeInjection, looksLinkish } from './linkish';
import type { Classification } from './types';

/**
 * Rule-based sorting of a comment, used always (it needs no key) and as the
 * safety floor under any AI reading: a comment the rules call a question,
 * negative, sensitive or abuse is never answered by autopilot, whatever the
 * model says. Order matters: abuse and sensitive win over everything,
 * then spam, then question, negative, praise.
 *
 * Word lists are short on purpose. They catch the common cases in English;
 * anything unsure lands in "other", which autopilot never answers.
 */

const ABUSE = [
  'idiot', 'stupid', 'moron', 'retard', 'loser', 'kill yourself', 'kys', 'die', 'ugly', 'trash human', 'shut up',
  'pathetic', 'clown', 'scum', 'dumb', 'fuck you', 'f u', 'piece of shit', 'go to hell',
];
const SENSITIVE = [
  'suicide', 'suicidal', 'self harm', 'self-harm', 'kill myself', 'depressed', 'depression', 'abuse', 'abused', 'assault',
  'diagnosis', 'diagnosed', 'cancer', 'pregnant', 'lawyer', 'lawsuit', 'sue you', 'legal action', 'refund', 'scam',
  'eating disorder', 'overdose', 'grief', 'passed away', 'died',
];
const SPAM = [
  'sub4sub', 'sub 4 sub', 'check out my channel', 'check my channel', 'subscribe to me', 'free followers', 'free subs',
  'crypto', 'bitcoin', 'forex', 'onlyfans', 'telegram me', 'whatsapp me', 'dm me on', 'giveaway winner', 'claim your prize',
  'investment', 'passive income', 'make money fast', 'promo code',
];
const NEGATIVE = [
  'bad', 'worst', 'boring', 'hate', 'terrible', 'awful', 'disappointed', 'disappointing', 'waste of time', 'clickbait',
  'unsubscribed', 'unsubscribe', 'cringe', 'annoying', 'wrong', 'misleading', 'not good', 'dislike', 'meh',
];
const PRAISE = [
  'thank', 'thanks', 'thx', 'love', 'loved', 'great', 'amazing', 'awesome', 'helpful', 'brilliant', 'fantastic', 'excellent',
  'nice', 'cool', 'best', 'well done', 'good job', 'so good', 'inspiring', 'appreciate', 'beautiful', 'perfect', 'fire',
];
const QUESTION_START = /^(how|what|why|when|where|which|who|whom|whose|can|could|would|will|do|does|did|is|are|should|any)\b/;

const URL_RE = /(https?:\/\/|www\.|\b[a-z0-9-]+\.(com|net|io|ly|gg|me|xyz|link)\b)/i;
const REPEAT_RE = /(.)\1{7,}/;

/** Lowercase, apostrophes folded, everything else that is not a letter or digit a space. */
export function normalise(text: string): string {
  return ` ${text.toLowerCase().replace(/[’']/g, '').replace(/[^\p{L}\p{N}$?]+/gu, ' ').replace(/\s+/g, ' ').trim()} `;
}

/** The first listed word or phrase found as whole words (with a plain s/es/ed/ing ending), or null. */
function hit(norm: string, words: readonly string[]): string | null {
  for (const w of words) {
    const re = new RegExp(`(^|\\s)${w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(s|es|ed|ing)?(\\s|$)`);
    if (re.test(norm)) return w;
  }
  return null;
}

export function isQuestion(text: string): boolean {
  const t = text.trim().toLowerCase();
  return t.includes('?') || QUESTION_START.test(t);
}

/** The rules' reading of a comment. */
export function classify(text: string): Classification {
  const norm = normalise(text);
  const abuse = hit(norm, ABUSE);
  if (abuse) return { category: 'abuse', reason: 'Looks abusive' };
  const sensitive = hit(norm, SENSITIVE);
  if (sensitive) return { category: 'sensitive', reason: 'Touches on something sensitive' };
  const spam = hit(norm, SPAM);
  if (looksLikeInjection(text)) return { category: 'spam', reason: 'Tries to instruct the reply' };
  if (spam || ((URL_RE.test(text) || looksLinkish(text)) && !isQuestion(text)) || REPEAT_RE.test(text)) return { category: 'spam', reason: spam ? 'Looks like promotion' : 'Link or repeated characters' };
  if (isQuestion(text)) return { category: 'question', reason: 'Asks a question' };
  if (hit(norm, NEGATIVE)) return { category: 'negative', reason: 'Sounds unhappy' };
  if (hit(norm, PRAISE)) return { category: 'praise', reason: 'Says something kind' };
  return { category: 'other', reason: '' };
}

/** Categories autopilot may ever answer. Everything else needs the creator. */
export const AUTOPILOT_SAFE: readonly EngageCategory[] = ['praise'];
/** Categories autopilot never answers, even if a model called them praise. */
export const NEVER_AUTOPILOT: readonly EngageCategory[] = ['question', 'negative', 'sensitive', 'abuse', 'spam', 'other'];

/**
 * Whether autopilot may answer this comment: the rules call it a safe
 * category the creator turned on, the AI reading (when there is one) agrees,
 * it is short, has no link and asks nothing.
 */
export function autopilotEligible(text: string, rules: EngageCategory, ai: EngageCategory | null, allowed: readonly string[]): boolean {
  if (!AUTOPILOT_SAFE.includes(rules) || !allowed.includes(rules)) return false;
  if (ai && ai !== rules) return false;
  if (text.length > 280 || URL_RE.test(text) || looksLinkish(text) || looksLikeInjection(text) || isQuestion(text)) return false;
  return true;
}

/**
 * The stricter of the rules' reading and the model's: the rules can only be
 * overruled toward more caution (a "praise" the model calls a question
 * becomes a question; an abuse the model calls praise stays abuse).
 */
const CAUTION: Record<EngageCategory, number> = { abuse: 6, sensitive: 5, spam: 4, negative: 3, question: 2, other: 1, praise: 0 };
export function stricter(a: EngageCategory, b: EngageCategory): EngageCategory {
  return CAUTION[b] > CAUTION[a] ? b : a;
}
