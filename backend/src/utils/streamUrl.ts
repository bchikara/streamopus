import { isIP } from 'node:net';

/**
 * Stream destinations are pushed to by the egress workers, so an address is
 * a place our servers connect to. Only rtmp, rtmps and srt; and in
 * production never a private, loopback or internal host, or a user could
 * point the workers at machines inside our network (SSRF). Names that
 * resolve to private addresses later (DNS rebinding) are not caught here;
 * the egress network policy is the backstop.
 */

export const STREAM_URL = /^(rtmps?|srt):\/\/[^\s]{3,500}$/;
export const MAX_DESTINATIONS = 10;

function privateHost(host: string): boolean {
  const h = host.replace(/^\[|\]$/g, '').toLowerCase();
  if (h === 'localhost' || h.endsWith('.localhost') || h.endsWith('.local') || h.endsWith('.internal')) return true;
  const v = isIP(h);
  if (v === 4) {
    const [a, b] = h.split('.').map(Number);
    return a === 0 || a === 10 || a === 127 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127);
  }
  if (v === 6) return h === '::' || h === '::1' || h.startsWith('fc') || h.startsWith('fd') || h.startsWith('fe80') || h.startsWith('::ffff:');
  // A bare name (no dot) is an internal service name such as a container.
  return !h.includes('.');
}

export function acceptableStreamUrl(url: unknown, production = process.env.NODE_ENV === 'production'): url is string {
  if (typeof url !== 'string' || !STREAM_URL.test(url)) return false;
  let host: string;
  try {
    host = new URL(url).hostname;
  } catch {
    return false;
  }
  return Boolean(host) && !(production && privateHost(host));
}

/** Builds the push addresses from saved destinations; null when any is not acceptable. */
export function streamTargets(destinations: unknown): string[] | null {
  if (!Array.isArray(destinations) || destinations.length === 0 || destinations.length > MAX_DESTINATIONS) return null;
  const urls: string[] = [];
  for (const d of destinations as Array<{ url?: unknown; streamKey?: unknown }>) {
    if (typeof d?.url !== 'string' || (d.streamKey !== undefined && d.streamKey !== null && typeof d.streamKey !== 'string')) return null;
    const key = typeof d.streamKey === 'string' ? d.streamKey : '';
    if (key.length > 500) return null;
    const url = key ? `${d.url.replace(/\/$/, '')}/${key}` : d.url;
    if (!acceptableStreamUrl(url)) return null;
    urls.push(url);
  }
  return urls;
}
