import { API_BASE_URL } from '@/lib/api-config';

/**
 * Turn a stored layer media path (/api/setups/assets/<file>) into a URL the
 * current page can load. Inside the local egress container the page is opened
 * as host.docker.internal, where "localhost" would point at the container, so
 * a localhost API address is rewritten to the page's own hostname.
 */
export function assetUrl(src: string): string {
  if (!src.startsWith('/api/')) return src;
  const api = new URL(API_BASE_URL);
  const local = (h: string) => h === 'localhost' || h === '127.0.0.1';
  if (typeof window !== 'undefined' && local(api.hostname) && !local(window.location.hostname)) api.hostname = window.location.hostname;
  return `${api.origin}${src}`;
}
