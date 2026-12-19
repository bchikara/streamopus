/**
 * A setup's saved banner list (StreamYard's banner list): name and second line
 * pairs the Show panel puts on air with one press. Saved on the Setup, so the
 * list comes back the next time that setup is used. Pure validation; the
 * frontend reads it in lib/stage/banners.ts.
 */

export interface SavedBanner { title: string; subtitle: string }

export const BANNER_LIMITS = { count: 20, title: 80, subtitle: 120 } as const;

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
// Same cleaning as the live show (utils/showState.ts): no control characters, single spaces.
const clean = (v: unknown, max: number): string => (typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max) : '');

/** Whatever is stored, as a clean list: no empty titles, no duplicates, at most the limit. */
export function normalizeBanners(raw: unknown): SavedBanner[] {
  if (!Array.isArray(raw)) return [];
  const out: SavedBanner[] = [];
  for (const b of raw) {
    if (!isObj(b)) continue;
    const banner = { title: clean(b.title, BANNER_LIMITS.title), subtitle: clean(b.subtitle, BANNER_LIMITS.subtitle) };
    if (!banner.title || out.some((x) => x.title === banner.title && x.subtitle === banner.subtitle)) continue;
    out.push(banner);
    if (out.length === BANNER_LIMITS.count) break;
  }
  return out;
}

export type ParsedBanners = { ok: true; banners: SavedBanner[] } | { ok: false; message: string };

/** Validates a request body `{ banners: [{ title, subtitle }] }`; too many, a missing name or an oversized field is refused, not trimmed. */
export function parseBanners(body: unknown): ParsedBanners {
  if (!isObj(body) || !Array.isArray(body.banners)) return { ok: false, message: 'Send the banner list.' };
  if (body.banners.length > BANNER_LIMITS.count) return { ok: false, message: `Keep up to ${BANNER_LIMITS.count} banners.` };
  for (const b of body.banners) {
    if (!isObj(b) || typeof b.title !== 'string' || !clean(b.title, BANNER_LIMITS.title)) return { ok: false, message: 'Every banner needs a name.' };
    if (b.subtitle !== undefined && typeof b.subtitle !== 'string') return { ok: false, message: 'A banner second line must be text.' };
    if (b.title.length > BANNER_LIMITS.title || (typeof b.subtitle === 'string' && b.subtitle.length > BANNER_LIMITS.subtitle)) return { ok: false, message: 'That banner is too long.' };
  }
  return { ok: true, banners: normalizeBanners(body.banners) };
}
