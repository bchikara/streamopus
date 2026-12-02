/**
 * Cursor pagination for the public API: newest first by (createdAt, _id), the
 * cursor an opaque base64url of "<ms>.<id>" of the last row returned. Rows
 * added while a client pages never shift or repeat a page (unlike offsets).
 */

export const DEFAULT_LIMIT = 20;
export const MAX_LIMIT = 100;

export interface Cursor { at: number; id: string }

export function encodeCursor(c: Cursor): string {
  return Buffer.from(`${c.at}.${c.id}`).toString('base64url');
}

/** The cursor, null when none was sent, or 'bad' for one this API did not make. */
export function decodeCursor(raw: unknown): Cursor | null | 'bad' {
  if (raw === undefined || raw === '') return null;
  if (typeof raw !== 'string' || raw.length > 80) return 'bad';
  const text = Buffer.from(raw, 'base64url').toString('utf8');
  const m = /^(\d{1,15})\.([0-9a-f]{24})$/.exec(text);
  return m ? { at: Number(m[1]), id: m[2] } : 'bad';
}

/** `limit` as asked, within 1..100; 'bad' for anything not a whole number. */
export function readLimit(raw: unknown): number | 'bad' {
  if (raw === undefined || raw === '') return DEFAULT_LIMIT;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 1) return 'bad';
  return Math.min(n, MAX_LIMIT);
}

/** The Mongo filter for rows after the cursor in (createdAt desc, _id desc) order. */
export function afterCursor<Id>(c: Cursor | null, toId: (s: string) => Id): Record<string, unknown> {
  if (!c) return {};
  const at = new Date(c.at);
  return { $or: [{ createdAt: { $lt: at } }, { createdAt: at, _id: { $lt: toId(c.id) } }] };
}

export interface Page<T> { object: 'list'; data: T[]; has_more: boolean; next_cursor: string | null }

/** One page from rows fetched with limit + 1 (the extra row says whether there is more). */
export function pageOf<R extends { _id: unknown; createdAt: Date }, T>(rows: R[], limit: number, view: (r: R) => T): Page<T> {
  const more = rows.length > limit;
  const shown = more ? rows.slice(0, limit) : rows;
  const last = shown[shown.length - 1];
  return { object: 'list', data: shown.map(view), has_more: more, next_cursor: more && last ? encodeCursor({ at: last.createdAt.getTime(), id: String(last._id) }) : null };
}
