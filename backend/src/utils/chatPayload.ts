/**
 * What a chat message may carry from the browser besides its text (security
 * review 2026-11-25). Link previews are made by the server only, so a preview
 * sent by the client is dropped; emoji and sticker pictures must be http(s)
 * links of sane length, else they are dropped (they render as <img src>).
 */

export const MAX_CHAT_URL = 2048;

export function safeHttpUrl(v: unknown, max = MAX_CHAT_URL): string | undefined {
  if (typeof v !== 'string' || !v || v.length > max) return undefined;
  try {
    const u = new URL(v);
    return u.protocol === 'https:' || u.protocol === 'http:' ? u.href : undefined;
  } catch {
    return undefined;
  }
}

/** The sent time, or now when it is missing or not a sane number. */
export function chatTimestamp(v: unknown, now = Date.now()): number {
  return typeof v === 'number' && Number.isFinite(v) && Math.abs(v - now) < 24 * 3600_000 ? v : now;
}
