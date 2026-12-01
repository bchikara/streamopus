/**
 * Pure part of the recent-errors buffer (lib/support/recentErrors.ts): turn
 * whatever was thrown into one short, cleaned line, and keep the newest five.
 * The cleaners are passed in (lib/monitoring/scrub.ts in the app), so
 * lib/support/__checks__/recent-errors.check.mjs runs this with plain Node.
 */

export interface RecentError { message: string; at: string; where?: string }

export const MAX_RECENT_ERRORS = 5;
const MAX_LEN = 200;

export interface Cleaners { text: (s: string) => string; url: (s: string) => string }

/** One entry from whatever was thrown; null when there is nothing worth showing. */
export function errorEntry(raw: unknown, path: string | undefined, now: Date, clean: Cleaners): RecentError | null {
  const text = raw instanceof Error ? `${raw.name}: ${raw.message}` : typeof raw === 'string' ? raw : '';
  const message = clean.text(text.replace(/\s+/g, ' ').trim()).slice(0, MAX_LEN);
  if (!message) return null;
  return { message, at: now.toISOString(), ...(path ? { where: clean.url(path).slice(0, 80) } : {}) };
}

/** Adds an entry, folding an immediate repeat of the same message, keeping the newest five. */
export function remember(list: readonly RecentError[], e: RecentError | null): RecentError[] {
  if (!e) return [...list];
  const last = list[list.length - 1];
  if (last && last.message === e.message) return [...list.slice(0, -1), e];
  return [...list, e].slice(-MAX_RECENT_ERRORS);
}
