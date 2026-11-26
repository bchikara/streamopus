/**
 * What a pasted link is, before anything is downloaded (Add recordings > From a link).
 * A direct link to a file (a CDN, Dropbox or Google Drive share) is imported;
 * a video page (YouTube, Vimeo and the like) is not: Cue does not take video
 * out of other sites' pages (their terms forbid it), so the person is told to
 * download their original file first. Dropbox and Drive share pages are
 * turned into their direct download links. Pure; checked by
 * __checks__/url-classify.check.ts.
 */

export type UrlVerdict =
  | { kind: 'file'; url: string; name: string }
  | { kind: 'page'; site: string; message: string }
  | { kind: 'invalid'; message: string };

const PAGE_SITES: Array<[RegExp, string]> = [
  [/(^|\.)(youtube\.com|youtube-nocookie\.com|youtu\.be)$/, 'YouTube'],
  [/(^|\.)vimeo\.com$/, 'Vimeo'],
  [/(^|\.)tiktok\.com$/, 'TikTok'],
  [/(^|\.)instagram\.com$/, 'Instagram'],
  [/(^|\.)(facebook\.com|fb\.watch)$/, 'Facebook'],
  [/(^|\.)(twitter\.com|x\.com)$/, 'X'],
  [/(^|\.)twitch\.tv$/, 'Twitch'],
];

const NOT_MEDIA_EXT = /\.(html?|php|aspx?|pdf|jpe?g|png|gif|webp|svg|zip|rar|7z|docx?|xlsx?|pptx?|txt|json|xml)$/i;
const MAX_URL = 2048;

export const pageMessage = (site: string): string =>
  `${site} page links can't be imported. Download the original file first (for your own videos, from ${site === 'YouTube' ? 'YouTube Studio' : `your ${site} account`}), then add it here, or paste a direct link to the file.`;

function fileNameOf(u: URL): string {
  const last = u.pathname.split('/').filter(Boolean).pop() ?? '';
  let name = last;
  try { name = decodeURIComponent(last); } catch { /* keep it as sent */ }
  name = name.replace(/[\u0000-\u001f]/g, '').trim().slice(0, 200);
  return name || `File from ${u.hostname}`;
}

/** Share pages that have a direct download form: Dropbox (?dl=1) and Google Drive (uc?export=download). */
function directForm(u: URL): { url: URL; name?: string } {
  const host = u.hostname.toLowerCase();
  if (/(^|\.)dropbox\.com$/.test(host) && /^\/(s|scl\/fi|sh)\//.test(u.pathname)) {
    const d = new URL(u.toString());
    d.searchParams.delete('raw');
    d.searchParams.set('dl', '1');
    return { url: d };
  }
  const drive = host === 'drive.google.com' ? u.pathname.match(/^\/file\/d\/([A-Za-z0-9_-]{10,})/) : null;
  if (drive) return { url: new URL(`https://drive.google.com/uc?export=download&id=${drive[1]}`), name: 'Google Drive file' };
  return { url: u };
}

export function classifyImportUrl(raw: unknown): UrlVerdict {
  if (typeof raw !== 'string' || !raw.trim()) return { kind: 'invalid', message: 'Paste a link to a video or audio file.' };
  const text = raw.trim();
  if (text.length > MAX_URL) return { kind: 'invalid', message: 'That link is too long.' };
  let u: URL;
  try { u = new URL(text); } catch { return { kind: 'invalid', message: 'That does not look like a link. Paste one that starts with https://.' }; }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return { kind: 'invalid', message: 'Paste a link that starts with https:// or http://.' };
  if (u.username || u.password) return { kind: 'invalid', message: 'Links with a user name or password in them cannot be imported.' };
  const host = u.hostname.toLowerCase().replace(/\.$/, '');
  if (!host) return { kind: 'invalid', message: 'That link has no address.' };
  const site = PAGE_SITES.find(([re]) => re.test(host));
  if (site) return { kind: 'page', site: site[1], message: pageMessage(site[1]) };
  if (NOT_MEDIA_EXT.test(u.pathname)) {
    const ext = u.pathname.split('.').pop()?.toUpperCase() ?? '';
    return { kind: 'invalid', message: `That link points to a ${ext} file. Cue imports video (MP4, MOV, WebM) and audio (MP3, WAV, M4A).` };
  }
  u.hash = '';
  const direct = directForm(u);
  return { kind: 'file', url: direct.url.toString(), name: direct.name ?? fileNameOf(u) };
}
