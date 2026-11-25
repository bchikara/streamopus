/**
 * @mentions in review comments. The comment is plain text; a mention is "@"
 * followed by the name of someone who has access (the owner, or a person with
 * an account who opened the review link), matched without case, longest name
 * first ("@Sam Lee" is Sam Lee, not Sam), and only when the name ends there
 * (not followed by a letter or digit). "@" inside a word (an email address) is
 * not a mention. The frontend mirrors this in lib/review/mentions.ts.
 * Pure; checked by __checks__/mentions.check.ts.
 */

export interface Mentionable { id: string; name: string }

export const MAX_MENTIONS = 20;
const WORDISH = /[\p{L}\p{N}_]/u;

/** Where each mention sits in the text: start of the "@", end after the name, and who. */
export interface MentionHit { start: number; end: number; id: string }

export function findMentions(body: string, people: ReadonlyArray<Mentionable>): MentionHit[] {
  const byLength = people.filter((p) => p.name.trim().length > 0).sort((a, b) => b.name.length - a.name.length);
  const hits: MentionHit[] = [];
  const lower = body.toLowerCase();
  for (let i = body.indexOf('@'); i !== -1; i = body.indexOf('@', i + 1)) {
    if (i > 0 && WORDISH.test(body[i - 1])) continue;
    const who = byLength.find((p) => {
      const name = p.name.trim().toLowerCase();
      if (!lower.startsWith(name, i + 1)) return false;
      const after = body[i + 1 + name.length];
      return after === undefined || !WORDISH.test(after);
    });
    if (!who) continue;
    const end = i + 1 + who.name.trim().length;
    hits.push({ start: i, end, id: who.id });
    i = end - 1;
  }
  return hits;
}

/** The distinct people mentioned, in the order they first appear, at most MAX_MENTIONS. */
export function mentionedIds(body: string, people: ReadonlyArray<Mentionable>): string[] {
  return [...new Set(findMentions(body, people).map((h) => h.id))].slice(0, MAX_MENTIONS);
}
