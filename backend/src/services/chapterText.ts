import type { ITranscriptWord } from '../models/Transcript';

/**
 * Text helpers shared by chapter detection and chapter titles: sentences cut
 * from timed words, and the content words of a sentence (lowercase, common
 * words removed, light stemming so "streams" and "stream" count as one).
 *
 * The common-word list is English. Other languages still segment (shared
 * words are shared words), but with more noise; that is not verified.
 */

export interface Sentence {
  index: number;
  startSec: number;
  endSec: number;
  text: string;
  speaker?: string;
  /** Stemmed content words, in order, repeats kept. */
  tokens: string[];
  /** Silence between the previous sentence and this one. */
  pauseBeforeSec: number;
}

const PAUSE_SPLIT_SEC = 1.5;
const MAX_SENTENCE_WORDS = 45;
const MIN_SENTENCE_WORDS = 3;

const STOPWORDS = new Set((
  'a about above after again against all also am an and any are aren as at be because been before being below between both but by '
  + 'can cannot could couldn did didn do does doesn doing don down during each few for from further had hadn has hasn have haven having '
  + 'he her here hers herself him himself his how i if in into is isn it its itself just ll me more most mustn my myself no nor not now '
  + 'of off on once only or other our ours ourselves out over own re same shan she should shouldn so some such than that the their theirs '
  + 'them themselves then there these they this those through to too under until up ve very was wasn we were weren what when where which '
  + 'while who whom why will with won would wouldn you your yours yourself yourselves '
  // Spoken filler: frequent in every part of a conversation, so it says nothing about the topic.
  + 'yeah yes yep okay ok um uh uhm hmm mhm oh ah like know mean going gonna gotta wanna really actually basically literally right thing '
  + 'things stuff lot lots kind sort bit get gets got getting want wants wanted say says said saying think thought well one ones two way '
  + 'make makes made making see look looks let lets come comes came go goes went good great something anything everything nothing someone '
  + 'everyone much many even still maybe probably definitely pretty quite sure take takes took put need needs back talk talking tell told '
  + 'guess little big able always never ever every around another first second third next last new time times today day'
).split(' '));

/** A boundary reads better just after these, so a sentence ends on them. */
const SENTENCE_END = /[.!?]["')\]]?$/;

function clean(words: ITranscriptWord[]): string {
  return words.map((w) => w.text.trim()).join(' ').replace(/\s+([,.!?;:])/g, '$1').trim();
}

/** Light suffix stripping: enough to match plurals and verb forms, never a full stemmer. */
export function stem(word: string): string {
  let w = word.replace(/'s$/, '').replace(/'/g, '');
  if (w.length > 4 && w.endsWith('ies')) return `${w.slice(0, -3)}y`;
  if (w.length > 4 && w.endsWith('sses')) return w.slice(0, -2);
  if (w.length > 3 && w.endsWith('s') && !/(ss|us|is)$/.test(w)) w = w.slice(0, -1);
  if (w.length > 5 && w.endsWith('ing')) return w.slice(0, -3);
  if (w.length > 4 && w.endsWith('ed')) return w.slice(0, -2);
  return w;
}

/** The words of a text as written, apostrophes kept inside words. */
export function spokenWords(text: string): string[] {
  return text.replace(/[’‘]/g, "'").match(/[\p{L}\p{N}]+(?:'[\p{L}]+)*/gu) ?? [];
}

/** The same words in lowercase. */
export function rawTokens(text: string): string[] {
  return spokenWords(text).map((w) => w.toLowerCase());
}

export function isStopword(raw: string): boolean {
  return STOPWORDS.has(raw) || STOPWORDS.has(raw.split("'")[0]);
}

/** Whether a raw word carries topic meaning: not common, not a bare number, not one or two letters. */
export function isContentWord(raw: string): boolean {
  return raw.length >= 3 && !isStopword(raw) && !/^\d+$/.test(raw);
}

export function contentTokens(text: string): string[] {
  return rawTokens(text).filter(isContentWord).map(stem);
}

/**
 * Cut timed words into sentences. A sentence ends at ., ! or ?, when someone
 * else starts talking, after a clear pause, or when it runs long (speech
 * recognition sometimes leaves out full stops).
 */
export function buildSentences(words: ITranscriptWord[]): Sentence[] {
  const sentences: Sentence[] = [];
  let cur: ITranscriptWord[] = [];
  let prevEnd = 0;
  const flush = () => {
    if (cur.length === 0) return;
    const text = clean(cur);
    sentences.push({
      index: sentences.length,
      startSec: cur[0].start,
      endSec: cur[cur.length - 1].end,
      text,
      ...(cur[0].speaker ? { speaker: cur[0].speaker } : {}),
      tokens: contentTokens(text),
      pauseBeforeSec: Math.max(0, cur[0].start - prevEnd),
    });
    prevEnd = cur[cur.length - 1].end;
    cur = [];
  };
  for (const w of words) {
    if (!w.text || !w.text.trim()) continue;
    const prev = cur[cur.length - 1];
    if (prev) {
      const ended = SENTENCE_END.test(prev.text.trim()) && cur.length >= MIN_SENTENCE_WORDS;
      const otherVoice = w.speaker !== prev.speaker;
      const paused = w.start - prev.end > PAUSE_SPLIT_SEC;
      if (ended || otherVoice || paused || cur.length >= MAX_SENTENCE_WORDS) flush();
    }
    cur.push(w);
  }
  flush();
  return sentences;
}
