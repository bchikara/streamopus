import { api } from '@/lib/api';

/** Overlay link over REST (/api/setups/:id/overlay, backend controllers/overlayController.ts). */

export type OverlayLink = { on: false } | { on: true; token: string; path: string; createdAt: string | null };
export type OverlayResult = { link: OverlayLink } | { error: string; status: number };

type Body = { overlay?: unknown; message?: string; status?: number; success?: boolean };

function readLink(raw: unknown): OverlayLink | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const o = raw as Record<string, unknown>;
  if (o.on === false) return { on: false };
  if (o.on === true && typeof o.token === 'string' && typeof o.path === 'string') return { on: true, token: o.token, path: o.path, createdAt: typeof o.createdAt === 'string' ? o.createdAt : null };
  return null;
}

function result(r: Body, fallback: string): OverlayResult {
  const link = r.success ? readLink(r.overlay) : null;
  return link ? { link } : { error: r.status === 0 ? 'Cannot reach Cue. Check your connection.' : r.message || fallback, status: r.status ?? 500 };
}

export const getOverlayLink = async (setupId: string): Promise<OverlayResult> => result((await api.get(`/api/setups/${setupId}/overlay`)) as Body, 'Could not load the overlay link.');
/** Turn on, or regenerate: the old link stops working at once. */
export const makeOverlayLink = async (setupId: string): Promise<OverlayResult> => result((await api.post(`/api/setups/${setupId}/overlay`, {})) as Body, 'Could not make the overlay link.');
export const turnOffOverlayLink = async (setupId: string): Promise<OverlayResult> => result((await api.delete(`/api/setups/${setupId}/overlay`)) as Body, 'Could not turn the overlay link off.');

/** The full address to paste into OBS: this site's origin plus /overlay/<secret>. */
export const overlayUrl = (path: string, format: 'landscape' | 'portrait' = 'landscape'): string =>
  `${typeof window === 'undefined' ? '' : window.location.origin}${path}${format === 'portrait' ? '?format=portrait' : ''}`;

/** What a hidden link shows: the address with the secret masked, so a screen share never leaks it. */
export const maskedUrl = (url: string): string => url.replace(/\/overlay\/[^?]+/, '/overlay/••••••••••••');
