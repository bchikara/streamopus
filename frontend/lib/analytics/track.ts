import { API_BASE_URL } from '@/lib/api-config';
import { logger } from '@/lib/logger';
import type { ClientEvent, ClientEventProps } from './events';

/**
 * The one browser-side product-analytics call (docs/ANALYTICS.md):
 *
 *   track('invite_link_copied', { role: 'guest' });
 *
 * Posts to Cue's own API, which checks the event, the person's "Share
 * product usage" choice and Global Privacy Control, then forwards it with the
 * account id only. No analytics script is loaded and nothing is stored in the
 * browser for it, so it needs no cookie consent. Fire and forget: never
 * throws, never waits.
 */
export function track<E extends ClientEvent>(event: E, props: ClientEventProps<E>): void {
  if (typeof window === 'undefined') return;
  try {
    const token = localStorage.getItem('token');
    void fetch(`${API_BASE_URL}/api/analytics/events`, {
      method: 'POST',
      credentials: 'include',
      keepalive: true,
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify({ event, props }),
    }).catch(() => undefined);
  } catch (err) {
    logger.debug('[analytics] not sent', { err: String(err) });
  }
}

/** `app_opened` once per page load; the server counts one a day. */
let opened = false;
export function trackAppOpened(): void {
  if (opened) return;
  opened = true;
  track('app_opened', {});
}
