/**
 * The host's social handles, kept on the brand kit and drawn by the Social
 * handles widget. Mirrors backend utils/socialHandles.ts (same rules, so what
 * the editor shows is what the server stores). A pasted profile link becomes
 * the bare handle; a leading @ is dropped; the website keeps host and path.
 */

export const SOCIAL_PLATFORMS = ['youtube', 'twitch', 'x', 'instagram', 'tiktok', 'linkedin', 'website'] as const;
export type SocialPlatform = (typeof SOCIAL_PLATFORMS)[number];
export type SocialHandles = Partial<Record<SocialPlatform, string>>;

export const PLATFORM_LABEL: Record<SocialPlatform, string> = {
  youtube: 'YouTube', twitch: 'Twitch', x: 'X', instagram: 'Instagram', tiktok: 'TikTok', linkedin: 'LinkedIn', website: 'Website',
};

const HOSTS: Record<Exclude<SocialPlatform, 'website'>, RegExp> = {
  youtube: /(^|\.)(youtube\.com|youtu\.be)$/,
  twitch: /(^|\.)twitch\.tv$/,
  x: /(^|\.)(x\.com|twitter\.com)$/,
  instagram: /(^|\.)instagram\.com$/,
  tiktok: /(^|\.)tiktok\.com$/,
  linkedin: /(^|\.)linkedin\.com$/,
};
/** Path words that come before the name on some sites (youtube.com/c/name, linkedin.com/in/name). */
const PREFIXES = new Set(['c', 'user', 'channel', 'in', 'company', 'school']);
const MAX = 60;

function parseUrl(raw: string): URL | null {
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : `https://${raw}`;
  try { return new URL(withScheme); } catch { return null; }
}

function cleanWebsite(raw: string): string {
  const u = parseUrl(raw);
  if (!u || !/^https?:$/.test(u.protocol) || !/^[a-z0-9-]+(\.[a-z0-9-]+)+$/i.test(u.hostname)) return '';
  const path = u.pathname.replace(/\/+$/, '');
  return `${u.hostname.replace(/^www\./i, '').toLowerCase()}${path}`.slice(0, MAX);
}

/** The name out of a profile link on that platform, or null when it is not one. */
function fromLink(platform: Exclude<SocialPlatform, 'website'>, raw: string): string | null {
  if (!/[/.]/.test(raw) || !/\.[a-z]{2,}(\/|$)/i.test(raw.split('?')[0])) return null;
  const u = parseUrl(raw);
  // A link to some other site is not a handle; a bare name with a dot (john.doe) is.
  if (!u || !HOSTS[platform].test(u.hostname.toLowerCase())) return raw.includes('/') ? '' : null;
  const parts = u.pathname.split('/').filter(Boolean);
  const first = parts[0] && PREFIXES.has(parts[0].toLowerCase()) ? parts[1] : parts[0];
  return first ?? '';
}

/** One handle cleaned for its platform: no @, a link turned into the name, odd characters dropped. Empty when nothing usable. */
export function normalizeHandle(platform: SocialPlatform, value: unknown): string {
  if (typeof value !== 'string') return '';
  const raw = value.trim();
  if (!raw) return '';
  if (platform === 'website') return cleanWebsite(raw);
  const name = fromLink(platform, raw) ?? raw;
  let decoded = name;
  try { decoded = decodeURIComponent(name); } catch { /* keep as typed */ }
  return decoded.replace(/^@+/, '').replace(/[^\w.-]/g, '').slice(0, MAX);
}

/** Every platform cleaned; empty ones left out. */
export function normalizeHandles(input: unknown): SocialHandles {
  const src = input && typeof input === 'object' ? (input as Record<string, unknown>) : {};
  const out: SocialHandles = {};
  for (const p of SOCIAL_PLATFORMS) {
    const h = normalizeHandle(p, src[p]);
    if (h) out[p] = h;
  }
  return out;
}

export interface HandleItem { platform: SocialPlatform; text: string }

/** What the widget shows, in platform order: `@name` for social platforms, the address for a website. */
export function handleList(handles: SocialHandles | undefined, only?: SocialPlatform[]): HandleItem[] {
  const clean = normalizeHandles(handles ?? {});
  return SOCIAL_PLATFORMS.filter((p) => clean[p] && (!only || only.length === 0 || only.includes(p)))
    .map((p) => ({ platform: p, text: p === 'website' || p === 'linkedin' ? String(clean[p]) : `@${String(clean[p])}` }));
}
