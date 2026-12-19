/**
 * @mentions, the same rule as backend utils/mentions.ts: "@" + the name of a
 * person with access, case-insensitive, longest name first, ending at a
 * non-letter; "@" inside a word is not a mention. Used to highlight mentions
 * and to offer names while typing.
 */

export interface Mentionable { id: string; name: string }
export type Segment = { text: string; mention?: string };

const WORDISH = /[\p{L}\p{N}_]/u;

/** The text cut into plain runs and mentions (with the person's id). */
export function segments(body: string, people: ReadonlyArray<Mentionable>): Segment[] {
  const byLength = people.filter((p) => p.name.trim()).sort((a, b) => b.name.length - a.name.length);
  const lower = body.toLowerCase();
  const out: Segment[] = [];
  let from = 0;
  for (let i = body.indexOf('@'); i !== -1; i = body.indexOf('@', i + 1)) {
    if (i > 0 && WORDISH.test(body[i - 1])) continue;
    const who = byLength.find((p) => {
      const name = p.name.trim().toLowerCase();
      const after = body[i + 1 + name.length];
      return lower.startsWith(name, i + 1) && (after === undefined || !WORDISH.test(after));
    });
    if (!who) continue;
    const end = i + 1 + who.name.trim().length;
    if (i > from) out.push({ text: body.slice(from, i) });
    out.push({ text: body.slice(i, end), mention: who.id });
    from = end;
    i = end - 1;
  }
  if (from < body.length) out.push({ text: body.slice(from) });
  return out;
}

/** The "@query" being typed just before the caret, or null: offers names while it is typed. */
export function typingMention(text: string, caret: number): { start: number; query: string } | null {
  const before = text.slice(0, caret);
  const at = before.lastIndexOf('@');
  if (at === -1 || (at > 0 && WORDISH.test(before[at - 1]))) return null;
  const query = before.slice(at + 1);
  if (query.length > 30 || /\n/.test(query) || /\s{2}/.test(query)) return null;
  return { start: at, query };
}

/** People whose name starts with (or has a word starting with) the query, best first, at most 6. */
export function suggest(people: ReadonlyArray<Mentionable>, query: string): Mentionable[] {
  const q = query.trim().toLowerCase();
  return people
    .filter((p) => !q || p.name.toLowerCase().startsWith(q) || p.name.toLowerCase().split(/\s+/).some((w) => w.startsWith(q)))
    .slice(0, 6);
}
