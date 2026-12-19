/**
 * Competitor channels, pure (social-demographics-competitors).
 *
 * What a person types becomes a channel id or a handle, or nothing. It is
 * user input that ends up in a YouTube API request, so it is never used as a
 * URL: a link is only read for the id or handle in its path, and only when
 * its host is YouTube's; the request itself is always built on Google's
 * fixed address with URLSearchParams (services/social/competitors/youtubeChannels.ts).
 */

/** Followed accounts per platform per workspace. */
export const MAX_COMPETITORS = 10;
export const CHANNEL_ID_RE = /^UC[A-Za-z0-9_-]{22}$/;
const HANDLE_RE = /^@?([A-Za-z0-9._-]{3,30})$/;
const YT_HOSTS = new Set(['youtube.com', 'www.youtube.com', 'm.youtube.com']);

export type ChannelRef = { kind: 'id'; id: string } | { kind: 'handle'; handle: string };

/** A channel id (UC...), @handle, or a youtube.com/channel/UC... or youtube.com/@handle link; null otherwise. */
export function parseChannelRef(raw: unknown): ChannelRef | null {
  if (typeof raw !== 'string') return null;
  const t = raw.trim();
  if (!t || t.length > 200) return null;
  if (CHANNEL_ID_RE.test(t)) return { kind: 'id', id: t };
  if (t.startsWith('@')) {
    const m = HANDLE_RE.exec(t);
    return m ? { kind: 'handle', handle: `@${m[1]}` } : null;
  }
  let url: URL;
  try { url = new URL(/^https?:\/\//i.test(t) ? t : `https://${t}`); } catch { return null; }
  if (!YT_HOSTS.has(url.hostname.toLowerCase()) || url.username || url.password || (url.port && url.port !== '443')) return null;
  const parts = url.pathname.split('/').filter(Boolean);
  if (parts[0] === 'channel' && parts[1] && CHANNEL_ID_RE.test(parts[1])) return { kind: 'id', id: parts[1] };
  if (parts[0]?.startsWith('@')) {
    const m = HANDLE_RE.exec(decodeURIComponent(parts[0]));
    return m ? { kind: 'handle', handle: `@${m[1]}` } : null;
  }
  return null;
}

export interface StatPoint { day: string; subscribers?: number; videos: number; views: number; avgViews?: number }

/** UTC day, YYYY-MM-DD. */
export const utcDay = (t: number): string => new Date(t).toISOString().slice(0, 10);

/** The next read: just after the next UTC midnight. */
export const nextDailyRead = (now: number): Date => new Date(Date.UTC(new Date(now).getUTCFullYear(), new Date(now).getUTCMonth(), new Date(now).getUTCDate() + 1, 0, 10));

/**
 * Change of a number over `days`: latest minus the reading at or before
 * (latest day - days); null when there is no reading that old or either is
 * missing (a hidden subscriber count never shows as a fall to zero).
 */
export function changeOver(points: StatPoint[], key: 'subscribers' | 'videos' | 'views', days: number): number | null {
  if (points.length < 2) return null;
  const sorted = [...points].sort((a, b) => a.day.localeCompare(b.day));
  const last = sorted[sorted.length - 1];
  const cutoff = utcDay(Date.parse(`${last.day}T00:00:00Z`) - days * 86_400_000);
  const base = [...sorted].reverse().find((p) => p.day <= cutoff) ?? (sorted[0].day < last.day ? sorted[0] : undefined);
  const a = base?.[key];
  const b = last[key];
  return typeof a === 'number' && typeof b === 'number' && base !== last ? b - a : null;
}

/** Units one daily read of `channels` channels costs: one channels.list per 50, one playlistItems.list each, one videos.list per 50 uploads. */
export const dailyUnits = (channels: number, uploadsEach = 10): number =>
  channels <= 0 ? 0 : Math.ceil(channels / 50) + channels + Math.ceil((channels * uploadsEach) / 50);

/** Average of the counts given (null when none). */
export function averageOf(xs: number[]): number | null {
  const ok = xs.filter((x) => Number.isFinite(x) && x >= 0);
  return ok.length ? Math.round(ok.reduce((s, x) => s + x, 0) / ok.length) : null;
}

const IG_NAME_RE = /^[A-Za-z0-9._]{1,30}$/;
const X_NAME_RE = /^[A-Za-z0-9_]{1,15}$/;
const IG_HOSTS = new Set(['instagram.com', 'www.instagram.com', 'm.instagram.com']);
const X_HOSTS = new Set(['x.com', 'www.x.com', 'twitter.com', 'www.twitter.com', 'mobile.twitter.com', 'mobile.x.com']);
const IG_RESERVED = new Set(['p', 'reel', 'reels', 'explore', 'stories', 'accounts']);
const X_RESERVED = new Set(['home', 'explore', 'search', 'settings', 'i', 'intent', 'share', 'messages', 'notifications']);

/** A name from `@name`, `name` or a link on the platform's own host (first path part); null otherwise. Never used as a URL. */
function nameRef(raw: unknown, re: RegExp, hosts: Set<string>, reserved: Set<string>): string | null {
  if (typeof raw !== 'string') return null;
  const t = raw.trim();
  if (!t || t.length > 200) return null;
  const bare = t.startsWith('@') ? t.slice(1) : t;
  if (re.test(bare)) return reserved.has(bare.toLowerCase()) ? null : bare;
  if (t.startsWith('@')) return null;
  let url: URL;
  try { url = new URL(/^https?:\/\//i.test(t) ? t : `https://${t}`); } catch { return null; }
  if (!hosts.has(url.hostname.toLowerCase()) || url.username || url.password || (url.port && url.port !== '443')) return null;
  let first = '';
  try { first = decodeURIComponent(url.pathname.split('/').filter(Boolean)[0] ?? '').replace(/^@/, ''); } catch { return null; }
  return re.test(first) && !reserved.has(first.toLowerCase()) ? first : null;
}

/** An Instagram username from @name, name or an instagram.com/name link. */
export const parseInstagramRef = (raw: unknown): string | null => nameRef(raw, IG_NAME_RE, IG_HOSTS, IG_RESERVED);

/** An X username from @name, name or an x.com/name (twitter.com) link. */
export const parseXRef = (raw: unknown): string | null => nameRef(raw, X_NAME_RE, X_HOSTS, X_RESERVED);
