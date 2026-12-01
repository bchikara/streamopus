/**
 * Cleaning chat that arrives from outside: platforms send plain text, but a
 * message may still carry markup, control characters or a wall of text, and
 * it can end up on the stream. Text is stripped of tags and entities, made
 * single-line, and capped; names likewise. The blocked-words mask replaces
 * listed words with their first letter and asterisks (like Twitch's and
 * YouTube's "blocked words"; the list is per workspace, blockedWords.ts; the
 * crew can still read the original in the panel when the mask is off).
 */

export const MAX_TEXT = 300;
export const MAX_AUTHOR = 40;

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', '#39': "'" };

function decodeEntities(s: string): string {
  return s.replace(/&(#\d{1,6}|#x[0-9a-f]{1,6}|[a-z]{2,6}|#39);/gi, (all, name: string) => {
    const key = name.toLowerCase();
    if (ENTITIES[key] !== undefined) return ENTITIES[key];
    const code = key.startsWith('#x') ? parseInt(key.slice(2), 16) : key.startsWith('#') ? parseInt(key.slice(1), 10) : NaN;
    return Number.isFinite(code) && code > 31 && code < 0x110000 ? String.fromCodePoint(code) : all;
  });
}

/** Tags out (twice, so `<<b>script>` does not leave a tag behind), entities decoded, then any `<` or `>` left is dropped. */
export function stripHtml(raw: string): string {
  let s = raw.replace(/<[^>]*>/g, '').replace(/<[^>]*>/g, '');
  s = decodeEntities(s);
  return s.replace(/[<>]/g, '');
}

/** One line, no control or bidi-override characters, spaces collapsed, capped on a whole character. */
export function cleanLine(raw: unknown, max: number): string {
  if (typeof raw !== 'string') return '';
  const s = stripHtml(raw)
    .replace(/[\u0000-\u001f\u007f-\u009f​-‏‪-‮⁦-⁩]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const chars = Array.from(s);
  return chars.length > max ? `${chars.slice(0, max - 1).join('')}…` : s;
}

export const cleanText = (raw: unknown): string => cleanLine(raw, MAX_TEXT);
export const cleanAuthor = (raw: unknown): string => cleanLine(raw, MAX_AUTHOR) || 'Viewer';

/**
 * The starting blocked-words list (OWNER-REVIEW: the owner reviews it; each
 * workspace can turn it off and add its own words, services/streamChat/blockedWords.ts).
 */
export const DEFAULT_BLOCKED_WORDS: readonly string[] = ['fuck', 'fucking', 'fucker', 'shit', 'bitch', 'cunt', 'asshole', 'bastard', 'dick', 'pussy', 'slut', 'whore', 'motherfucker', 'nigger', 'faggot', 'retard'];

const escapeRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** A masker for a word list: each listed word or phrase, standing alone, keeps its first letter and the rest become asterisks. */
export function wordMasker(words: readonly string[]): (text: string) => string {
  const list = [...new Set(words.map((w) => w.trim().toLowerCase()).filter(Boolean))].sort((a, b) => b.length - a.length);
  if (!list.length) return (text) => text;
  const pattern = new RegExp(`(?<![\\p{L}\\p{N}])(${list.map(escapeRe).join('|')})(?![\\p{L}\\p{N}])`, 'giu');
  return (text) => text.replace(pattern, (w) => {
    const [first, ...rest] = Array.from(w);
    return first + rest.map((c) => (/\s/u.test(c) ? c : '*')).join('');
  });
}

/** "fuck" -> "f***" with the starting list: the first letter stays so the sentence still reads. */
export const maskProfanity = wordMasker(DEFAULT_BLOCKED_WORDS);
