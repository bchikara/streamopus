import { DEFAULT_QUOTE_STYLE, sanitizeQuoteStyle, type QuoteStyle } from './quoteCard';
import { NAME_MAX, QUOTE_MAX_CHARS, plainText, tidyQuote } from './quoteText';

/**
 * The rules around a saved quote card: what a request may set, when a made
 * file is out of date, and how much of the take the video plays. Pure;
 * checked by utils/__checks__/quote-text.check.ts.
 */

/** Sound before the first word and after the last, so the line is not clipped. */
export const VIDEO_LEAD_SEC = 0.25;
export const VIDEO_TAIL_SEC = 0.6;
/** Longest line a video is made of (35 words is well under this). */
export const VIDEO_MAX_SEC = 30;

export interface QuoteCardInput { text: string; speaker: string; show: string; style: QuoteStyle }

/**
 * A card's fields from a request; `base` fills what was not sent. The text is
 * tidied and kept in curly quotes; a quote with no words is refused.
 */
export function cleanCardInput(body: unknown, base: QuoteCardInput): QuoteCardInput | string {
  const b = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
  const text = typeof b.text === 'string' ? tidyQuote(b.text) : base.text;
  if (!text) return 'Write the quote first.';
  if (typeof b.text === 'string' && b.text.trim().length > QUOTE_MAX_CHARS * 1.5) return `Keep the quote under ${QUOTE_MAX_CHARS} characters.`;
  return {
    text,
    speaker: typeof b.speaker === 'string' ? plainText(b.speaker, NAME_MAX) : base.speaker,
    show: typeof b.show === 'string' ? plainText(b.show, NAME_MAX) : base.show,
    style: sanitizeQuoteStyle(b.style, base.style ?? DEFAULT_QUOTE_STYLE),
  };
}

/** Everything that changes the picture, as one key: a made file with another key is out of date. */
export function quoteLook(card: QuoteCardInput): string {
  const s = card.style;
  return [card.text, card.speaker, card.show, s.layout, s.size, s.picture, s.background, s.text, s.accent, s.font, s.logo ? 1 : 0].join('|');
}

/** The part of the take the video plays: the line plus a little air, inside the take. */
export function videoRange(startSec: number, endSec: number, takeSec: number): { startSec: number; endSec: number } {
  const start = Math.max(0, startSec - VIDEO_LEAD_SEC);
  const limit = takeSec > 0 ? takeSec : Number.POSITIVE_INFINITY;
  const end = Math.min(limit, endSec + VIDEO_TAIL_SEC, start + VIDEO_MAX_SEC);
  return { startSec: Math.round(start * 1000) / 1000, endSec: Math.round(Math.max(end, start + 0.5) * 1000) / 1000 };
}
