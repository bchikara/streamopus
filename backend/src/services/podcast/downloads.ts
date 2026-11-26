import { createHash } from 'crypto';

/**
 * Which enclosure requests count as a download, close to the IAB Podcast
 * Measurement guidelines (v2.2) without their full byte-threshold rules:
 * - one listener is a salted hash of address + browser (the address is never stored);
 * - the same listener counts once per episode in any 24 hours;
 * - only the first byte range counts (no Range, or a range from byte 0),
 *   a player's later ranges while it streams are the same listen;
 * - Apple's 2-byte probe (bytes=0-1) and known bots, crawlers and HTTP
 *   libraries never count; neither does a request without a browser name.
 * Pure apart from the store it is given (checked by __checks__/podcast-downloads.check.ts).
 */

export const DEDUPE_MS = 24 * 3600 * 1000;

const BOTS = /bot\b|bot\/|crawler|spider|slurp|curl\/|wget\/|python-requests|python-urllib|aiohttp|go-http-client|java\/|libwww|httpclient|headlesschrome|phantomjs|facebookexternalhit|preview|feedfetcher|feedburner|uptime|pingdom|monitor|ahrefs|semrush|mj12|dotbot|petalbot|bytespider|gptbot|ccbot|amazonbot|applebot|googlebot|bingbot|yandex|baiduspider|duckduckbot/i;

export function isBot(ua: string | undefined): boolean {
  if (!ua || ua.trim().length < 3) return true;
  return BOTS.test(ua);
}

/** Does this Range header (or none) start a listen? Later ranges and 1-2 byte probes do not. */
export function firstRange(range: string | undefined): boolean {
  if (!range) return true;
  const m = /^bytes=(\d*)-(\d*)$/.exec(range.trim());
  if (!m || m[1] !== '0') return false;
  return !(m[2] !== '' && Number(m[2]) <= 1);
}

/** The stored listener id: a salted SHA-256 of address and browser, cut to 32 hex characters. */
export function visitorHash(ip: string, ua: string, salt: string): string {
  return createHash('sha256').update(`${salt}\n${ip}\n${ua}`).digest('hex').slice(0, 32);
}

export interface DownloadStore {
  /** When this listener last counted for this episode, or null. */
  lastAt(episodeId: string, visitor: string): Promise<Date | null>;
  /** Record a counted download (and add one to the episode's total). */
  add(episodeId: string, visitor: string, at: Date): Promise<void>;
}

export interface DownloadRequest { episodeId: string; ip: string; ua: string | undefined; range: string | undefined; now: Date; salt: string }
export type DownloadResult = 'counted' | 'bot' | 'range' | 'repeat';

/** Decide and, when it counts, record. */
export async function countDownload(store: DownloadStore, r: DownloadRequest): Promise<DownloadResult> {
  if (isBot(r.ua)) return 'bot';
  if (!firstRange(r.range)) return 'range';
  const visitor = visitorHash(r.ip, r.ua ?? '', r.salt);
  const last = await store.lastAt(r.episodeId, visitor);
  if (last && r.now.getTime() - last.getTime() < DEDUPE_MS) return 'repeat';
  await store.add(r.episodeId, visitor, r.now);
  return 'counted';
}

/** Days ending today (UTC) with their counts, oldest first, zero-filled. */
export function dailySeries(rows: ReadonlyArray<{ day: string; count: number }>, days: number, now: Date): Array<{ day: string; count: number }> {
  const byDay = new Map(rows.map((r) => [r.day, r.count]));
  const out: Array<{ day: string; count: number }> = [];
  for (let i = days - 1; i >= 0; i--) {
    const day = new Date(now.getTime() - i * 86_400_000).toISOString().slice(0, 10);
    out.push({ day, count: byDay.get(day) ?? 0 });
  }
  return out;
}
