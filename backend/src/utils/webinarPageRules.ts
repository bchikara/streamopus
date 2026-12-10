import { youtubeId } from './watchEmbed';

/**
 * The branded registration, thank-you and replay pages (tracker
 * web-branded-pages-crm), pure: the custom address (slug), the cover image
 * or video, speakers, agenda, the thank-you message and redirect, and the
 * page theme. Colours, fonts and logo come from the webinar's brand kit
 * (models/Brand.ts); contrast is checked where the page is drawn (frontend
 * lib/webinar/brandTheme.ts), since the editor's live preview needs it too.
 *
 * Patterns: Livestorm's event page (cover, speakers with photo and bio,
 * agenda, custom thank-you message and redirect), Zoom Webinars branding
 * (banner, logo, colour), Luma's custom event address.
 *
 * Safety: images are only the host's own uploads (/api/setups/assets/...),
 * never an outside address the page would load; a cover video is only a
 * YouTube or Vimeo video, stored as the player address Cue builds itself
 * (privacy-enhanced youtube-nocookie, Vimeo dnt=1); the redirect is an https
 * address without user name or password, followed by the visitor's browser
 * only (the server never requests it).
 */

export const PAGE_THEMES = ['light', 'brand'] as const;
export type PageTheme = (typeof PAGE_THEMES)[number];
export type CoverKind = 'none' | 'image' | 'video';

export interface Speaker { name: string; title: string; bio: string; photo: string }
export interface AgendaItem { at: string; title: string; detail: string }

export interface PageDesign {
  /** light = white page with the brand accent; brand = the brand kit's own background and text colours. */
  theme: PageTheme;
  cover: { kind: CoverKind; url: string };
  speakers: Speaker[];
  agenda: AgendaItem[];
  thankYou: { message: string; redirectUrl: string };
}

export const PAGE_DEFAULTS: PageDesign = {
  theme: 'light', cover: { kind: 'none', url: '' }, speakers: [], agenda: [], thankYou: { message: '', redirectUrl: '' },
};

export const MAX_SPEAKERS = 8;
export const MAX_AGENDA = 20;
export const THANKS_MAX = 1000;
export const BIO_MAX = 600;
export const URL_MAX = 500;

const line = (v: unknown, max: number): string => (typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max) : '');
const para = (v: unknown, max: number): string =>
  (typeof v === 'string' ? v.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, ' ').replace(/\n{3,}/g, '\n\n').trim().slice(0, max) : '');

const OWN_IMAGE = /^\/api\/setups\/assets\/[0-9a-f-]{36}\.(png|jpg|jpeg|webp)$/;
export const isOwnImage = (v: unknown): v is string => typeof v === 'string' && OWN_IMAGE.test(v);

/** The player address Cue builds for a YouTube or Vimeo link; '' for anything else. */
export function coverVideoUrl(raw: string): string {
  const yt = youtubeId(raw);
  if (yt) return `https://www.youtube-nocookie.com/embed/${yt}`;
  let u: URL;
  try { u = new URL(raw); } catch { return ''; }
  const host = u.hostname.replace(/^www\./, '');
  const m = host === 'vimeo.com' ? /^\/(\d{4,12})(\/|$)/.exec(u.pathname) : host === 'player.vimeo.com' ? /^\/video\/(\d{4,12})(\/|$)/.exec(u.pathname) : null;
  return m ? `https://player.vimeo.com/video/${m[1]}?dnt=1` : '';
}

/** An https address the visitor's browser may be sent to after registering; '' when it is not one. */
export function safeRedirect(raw: unknown): string {
  if (typeof raw !== 'string' || !raw.trim() || raw.length > URL_MAX) return '';
  let u: URL;
  try { u = new URL(raw.trim()); } catch { return ''; }
  if (u.protocol !== 'https:' || u.username || u.password || !u.hostname.includes('.')) return '';
  return u.toString();
}

function coverOf(v: unknown): PageDesign['cover'] | string {
  const c = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>;
  if (c.kind === 'image') return isOwnImage(c.url) ? { kind: 'image', url: c.url } : 'Upload the cover picture as a PNG, JPEG or WebP.';
  if (c.kind === 'video') {
    const url = typeof c.url === 'string' && c.url.length <= URL_MAX ? coverVideoUrl(c.url.trim()) : '';
    return url ? { kind: 'video', url } : 'The cover video must be a YouTube or Vimeo link.';
  }
  return { kind: 'none', url: '' };
}

function speakersOf(v: unknown): Speaker[] | string {
  if (!Array.isArray(v)) return [];
  if (v.length > MAX_SPEAKERS) return `Add up to ${MAX_SPEAKERS} speakers.`;
  const out: Speaker[] = [];
  for (const raw of v) {
    const s = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
    const name = line(s.name, 80);
    if (!name) return 'Every speaker needs a name.';
    if (s.photo && !isOwnImage(s.photo)) return `Upload ${name}'s photo as a PNG, JPEG or WebP.`;
    out.push({ name, title: line(s.title, 120), bio: para(s.bio, BIO_MAX), photo: isOwnImage(s.photo) ? s.photo : '' });
  }
  return out;
}

function agendaOf(v: unknown): AgendaItem[] | string {
  if (!Array.isArray(v)) return [];
  if (v.length > MAX_AGENDA) return `Add up to ${MAX_AGENDA} agenda items.`;
  const out: AgendaItem[] = [];
  for (const raw of v) {
    const a = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
    const title = line(a.title, 120);
    if (!title) return 'Every agenda item needs a title.';
    out.push({ at: line(a.at, 20), title, detail: para(a.detail, 300) });
  }
  return out;
}

/** The host's page design as saved, merged over what was there; a message for the first thing that is wrong. */
export function sanitizePage(input: unknown, prev: Partial<PageDesign> | null | undefined): PageDesign | string {
  const b = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>;
  const base: PageDesign = { ...PAGE_DEFAULTS, ...(prev ?? {}) };
  const out: PageDesign = { ...base, thankYou: { ...base.thankYou } };
  if ('theme' in b) out.theme = (PAGE_THEMES as readonly unknown[]).includes(b.theme) ? (b.theme as PageTheme) : 'light';
  if ('cover' in b) { const c = coverOf(b.cover); if (typeof c === 'string') return c; out.cover = c; }
  if ('speakers' in b) { const s = speakersOf(b.speakers); if (typeof s === 'string') return s; out.speakers = s; }
  if ('agenda' in b) { const a = agendaOf(b.agenda); if (typeof a === 'string') return a; out.agenda = a; }
  if (b.thankYou && typeof b.thankYou === 'object') {
    const t = b.thankYou as Record<string, unknown>;
    if ('message' in t) out.thankYou.message = para(t.message, THANKS_MAX);
    if ('redirectUrl' in t) {
      const r = safeRedirect(t.redirectUrl);
      if (t.redirectUrl && !r) return 'The thank-you redirect must be a full https:// address.';
      out.thankYou.redirectUrl = r;
    }
  }
  return out;
}

export const pageOf = (v: Partial<PageDesign> | null | undefined): PageDesign => {
  const p = sanitizePage(v ?? {}, null);
  return typeof p === 'string' ? PAGE_DEFAULTS : p;
};

/* The custom address: /register/<slug>. */

export const SLUG_MIN = 3;
export const SLUG_MAX = 60;
const SLUG = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/;
/** Words a page address must not be, so a slug never reads as part of the app. */
const RESERVED_SLUGS = new Set(['admin', 'api', 'app', 'cue', 'dashboard', 'help', 'login', 'new', 'register', 'settings', 'signin', 'signup', 'support', 'watch', 'www']);

export type SlugResult = { ok: true; slug: string | null } | { ok: false; message: string };

/** Empty clears it (the page keeps its random address); otherwise lower-case letters, digits and single hyphens. */
export function readSlug(raw: unknown): SlugResult {
  if (raw === null || raw === undefined || (typeof raw === 'string' && !raw.trim())) return { ok: true, slug: null };
  if (typeof raw !== 'string') return { ok: false, message: 'The page address was not understood.' };
  const s = raw.trim().toLowerCase();
  if (s.length < SLUG_MIN || s.length > SLUG_MAX) return { ok: false, message: `The page address must be ${SLUG_MIN} to ${SLUG_MAX} characters.` };
  if (!SLUG.test(s) || s.includes('--')) return { ok: false, message: 'Use lower-case letters, numbers and single hyphens in the page address.' };
  if (RESERVED_SLUGS.has(s)) return { ok: false, message: 'That page address is reserved. Pick another.' };
  return { ok: true, slug: s };
}

/** A registration page is found by its random id first, then by its slug, so a slug can never take over a page's link. */
export const isSlugShaped = (v: string): boolean => SLUG.test(v) && v.length >= SLUG_MIN && v.length <= SLUG_MAX;
