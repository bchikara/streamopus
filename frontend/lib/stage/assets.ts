import { API_BASE_URL } from '@/lib/api-config';
import { packFileUrl } from '@/lib/packs/bridge';

/**
 * Turn a stored layer media path (/api/setups/assets/<file>) into a URL the
 * current page can load. Inside the local egress container the page is opened
 * as host.docker.internal, where "localhost" would point at the container, so
 * a localhost API address is rewritten to the page's own hostname.
 */
export function assetUrl(src: string): string {
  // A file of an imported show pack (a stinger) loads from the pack origin (lib/packs/bridge.ts).
  if (src.startsWith('@pack/')) return packFileUrl(src);
  if (!src.startsWith('/api/')) return src;
  const api = new URL(API_BASE_URL);
  const local = (h: string) => h === 'localhost' || h === '127.0.0.1';
  if (typeof window !== 'undefined' && local(api.hostname) && !local(window.location.hostname)) api.hostname = window.location.hostname;
  return `${api.origin}${src}`;
}
