/**
 * The embeddable player (stream-embed-player-chat), pure: who may frame it
 * (CSP frame-ancestors), its access mode, and embed viewers' chat names.
 * The iframe code is built in the browser (frontend lib/embed/snippet.ts).
 * Checked by utils/__checks__/embed-rules.check.ts.
 *
 * Access: 'registration' (the default) never plays: the frame shows the event
 * and a button that opens the registration page in a new tab, so an embed is
 * never a way around registration or a ticket. 'public' plays the audience
 * feed (or the replay) to anyone and lets a viewer chat under a name; the
 * host turns it on and it is refused while tickets are on.
 */

export type EmbedAccess = 'registration' | 'public';
export const EMBED_ACCESS: readonly EmbedAccess[] = ['registration', 'public'];

export const MAX_DOMAINS = 20;
const HOST = /^(\*\.)?([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;
const LOCAL = /^localhost(:\d{1,5})?$/;

/**
 * One allowed site as the host typed it ("example.com", "https://blog.example.com/",
 * "*.example.com") to a CSP source, https only. null when it is not a site.
 */
export function domainSource(raw: unknown, allowLocal = false): string | null {
  if (typeof raw !== 'string') return null;
  let s = raw.trim().toLowerCase();
  if (!s || s.length > 200) return null;
  s = s.replace(/^https?:\/\//, '').replace(/\/.*$/, '');
  if (allowLocal && LOCAL.test(s)) return `http://${s}`;
  if (!HOST.test(s)) return null;
  return `https://${s}`;
}

/** The host's list cleaned: valid sites only, no repeats, at most MAX_DOMAINS. Returns the sources and what was dropped. */
export function cleanDomains(raw: unknown, allowLocal = false): { sources: string[]; dropped: string[] } {
  const list = Array.isArray(raw) ? raw : typeof raw === 'string' ? raw.split(/[\s,]+/) : [];
  const sources: string[] = [];
  const dropped: string[] = [];
  for (const item of list) {
    if (typeof item === 'string' && !item.trim()) continue;
    const src = domainSource(item, allowLocal);
    if (!src) { dropped.push(String(item).slice(0, 60)); continue; }
    if (!sources.includes(src) && sources.length < MAX_DOMAINS) sources.push(src);
  }
  return { sources, dropped };
}

/**
 * The frame-ancestors value for an embed: Cue itself always (the preview in
 * the host's settings), then the host's sites, or any site when the list is
 * empty (open, the default for public streams). A missing or turned-off embed
 * gets 'none'.
 */
export function frameAncestors(o: { exists: boolean; enabled: boolean; domains: readonly string[]; self: string }): string {
  if (!o.exists || !o.enabled) return "'none'";
  if (o.domains.length === 0) return '*';
  return ["'self'", o.self, ...o.domains].filter((v, i, a) => v && a.indexOf(v) === i).join(' ');
}

/** Whether the embed may play: public access, and never while tickets are sold. */
export const embedPlays = (o: { access: EmbedAccess; ticketsOn: boolean }): boolean => o.access === 'public' && !o.ticketsOn;

export const EMBED_VIEWER_NAME_MAX = 40;

/** A chat name for an embed viewer; a default when they gave none. */
export function viewerName(raw: unknown, fallbackDigits: number): string {
  const s = typeof raw === 'string' ? raw.replace(/[\u0000-\u001f\u007f<>]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, EMBED_VIEWER_NAME_MAX) : '';
  return s || `Viewer ${String(Math.abs(Math.floor(fallbackDigits)) % 1000).padStart(3, '0')}`;
}
