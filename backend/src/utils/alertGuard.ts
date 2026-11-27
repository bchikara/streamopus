/**
 * Guards for alert text that viewers control (names, tip notes, chat
 * commands): rude words are masked on screen and never spoken, links are not
 * read out, and what the voice reads is short. Word-start matching on letters
 * only (with common number-for-letter swaps), so "class" or "Scunthorpe" pass.
 * The list is deliberately small; extend BLOCKED_PREFIX / BLOCKED_WORD. Pure.
 */

/** Any word starting with one of these is masked. */
const BLOCKED_PREFIX = ['fuck', 'shit', 'bitch', 'cunt', 'nigg', 'fagg', 'retard', 'whore', 'slut', 'bastard', 'twat', 'wank', 'motherf', 'pussy', 'tranny'];
/** Whole words only (they start other harmless words). */
const BLOCKED_WORD = ['ass', 'asses', 'asshole', 'dick', 'dicks', 'cock', 'cocks', 'piss', 'prick', 'tits', 'fag', 'fags', 'kys', 'rape', 'nazi', 'kike', 'kikes', 'spic', 'spics', 'chink', 'chinks'];

const SWAPS: Record<string, string> = { 0: 'o', 1: 'i', 3: 'e', 4: 'a', 5: 's', 7: 't', '@': 'a', $: 's', '!': 'i' };
const plain = (word: string): string => Array.from(word.toLowerCase()).map((c) => SWAPS[c] ?? c).join('').replace(/[^a-z]/g, '');

export function isRude(word: string): boolean {
  const w = plain(word);
  if (w.length < 3) return false;
  return BLOCKED_WORD.includes(w) || BLOCKED_PREFIX.some((p) => w.startsWith(p));
}

/** Rude words replaced by asterisks of the same length. */
export function maskProfanity(text: string): { text: string; masked: boolean } {
  let masked = false;
  const out = text.replace(/[\p{L}\p{N}@$!]+/gu, (word) => {
    if (!isRude(word)) return word;
    masked = true;
    return '*'.repeat(Array.from(word).length);
  });
  return { text: out, masked };
}

export const SPEECH_MAX_CHARS = 180;

const URL_RE = /\b(?:https?:\/\/|www\.)\S+|\b[\w-]+\.(?:com|net|org|io|gg|tv|ly|me|co|xyz)(?:\/\S*)?/gi;

/** One part of the spoken line: links named, masked words and symbols dropped. */
function speakable(text: string): string {
  return maskProfanity(text).text
    .replace(URL_RE, ' a link ')
    .replace(/\*+/g, ' ')
    .replace(/[^\p{L}\p{N}\s.,!?'’:;$€£%-]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * What the voice says for an alert: the headline, then the viewer's message
 * unless it had rude words (then only the headline). Cut at a word under
 * SPEECH_MAX_CHARS. Null when nothing sayable is left.
 */
export function speechText(headline: string, message?: string): string | null {
  const head = speakable(headline);
  const note = message && !maskProfanity(message).masked && !/\*{2,}/.test(message) ? speakable(message) : '';
  let line = [head, note].filter(Boolean).join('. ');
  if (Array.from(line).length > SPEECH_MAX_CHARS) {
    const cut = Array.from(line).slice(0, SPEECH_MAX_CHARS).join('');
    const space = cut.lastIndexOf(' ');
    line = (space > SPEECH_MAX_CHARS / 2 ? cut.slice(0, space) : cut).trim();
  }
  return /[\p{L}\p{N}]/u.test(line) ? line : null;
}

/** About how long the voice takes: 2.5 words a second plus a breath, ms. */
export const speechMs = (text: string): number => 1200 + Math.ceil(text.split(/\s+/).filter(Boolean).length * 400);
