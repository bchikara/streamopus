import { defaultPolicy, type FetchPolicy } from './safeFetch';
import { classifyImportUrl } from './urlClassify';

/**
 * Add recordings > From Google Drive / From Dropbox: what the browser's picker
 * sent, checked before anything is downloaded. Pure; checked by
 * __checks__/cloud-import.check.ts.
 *
 * Google Drive: the Google Picker (drive.file scope, so Cue only ever sees the
 * files the person picked) hands back file ids; the server downloads each one
 * from the Drive API with the person's short-lived access token. The token is
 * only sent to www.googleapis.com, never to a host a redirect points at.
 * Dropbox: the Dropbox Chooser hands back links (no token at all); the server
 * fetches them through the same SSRF-guarded download as any link, and every
 * hop must stay on Dropbox's own hosts.
 */

export type CloudSource = 'drive' | 'dropbox';

export interface CloudPick { url: string; name: string; declaredBytes: number | null }

export type PickVerdict = { ok: true; picks: CloudPick[] } | { ok: false; message: string };

/** At most this many files per pick (the pickers are set to the same number). */
export const MAX_PICKS = 10;

const DRIVE_API_HOST = 'www.googleapis.com';
const DRIVE_HOSTS = /^(www\.googleapis\.com|[a-z0-9-]+\.googleusercontent\.com)$/;
const DROPBOX_HOSTS = /^((www\.)?dropbox\.com|([a-z0-9-]+\.)*dropboxusercontent\.com)$/;
const LOCAL_HOSTS = /^(localhost|127\.0\.0\.1|\[::1\])$/;
const DRIVE_ID = /^[A-Za-z0-9_-]{10,200}$/;
const TOKEN = /^[A-Za-z0-9._~+/=-]{20,4096}$/;

const hostOf = (raw: string): string => raw.toLowerCase().replace(/\.$/, '');

/**
 * May a download for this source go to this host (the start and every redirect)?
 * A pasted link may go anywhere public (ssrfGuard still applies). With the
 * test-only URL_IMPORT_ALLOW_PRIVATE, a local test server stands in for the cloud.
 */
export function cloudHostAllowed(source: CloudSource | 'link', host: string, allowPrivate: boolean): boolean {
  const h = hostOf(host);
  if (source === 'link') return true;
  if (allowPrivate && LOCAL_HOSTS.test(h)) return true;
  return source === 'drive' ? DRIVE_HOSTS.test(h) : DROPBOX_HOSTS.test(h);
}

/** The Google token goes to the Drive API host only, never to a redirect target. */
export const driveAuthHost = (host: string): boolean => hostOf(host) === DRIVE_API_HOST;

export const driveFileUrl = (id: string): string =>
  `https://${DRIVE_API_HOST}/drive/v3/files/${encodeURIComponent(id)}?alt=media&supportsAllDrives=true`;

export function cleanName(raw: unknown, fallback: string): string {
  const name = typeof raw === 'string' ? raw.replace(/[\u0000-\u001f]/g, '').trim().slice(0, 200) : '';
  return name || fallback;
}

const sizeOf = (raw: unknown): number | null => (typeof raw === 'number' && Number.isFinite(raw) && raw > 0 ? Math.floor(raw) : null);

function listOf(raw: unknown): unknown[] | string {
  if (!Array.isArray(raw) || raw.length === 0) return 'Choose at least one file.';
  if (raw.length > MAX_PICKS) return `Choose up to ${MAX_PICKS} files at a time.`;
  return raw;
}

const field = (o: unknown, k: string): unknown => (o && typeof o === 'object' ? (o as Record<string, unknown>)[k] : undefined);

/** A plausible Google access token (never logged, never kept past the download). */
export const looksLikeToken = (raw: unknown): raw is string => typeof raw === 'string' && TOKEN.test(raw);

/** Google Picker results: [{id, name, mimeType, sizeBytes}]. Google Docs, Sheets and folders are refused. */
export function parseDrivePicks(raw: unknown): PickVerdict {
  const list = listOf(raw);
  if (typeof list === 'string') return { ok: false, message: list };
  const picks: CloudPick[] = [];
  for (const f of list) {
    const id = field(f, 'id');
    if (typeof id !== 'string' || !DRIVE_ID.test(id)) return { ok: false, message: 'Google Drive sent a file Cue could not read. Choose it again.' };
    const name = cleanName(field(f, 'name'), 'Google Drive file');
    const mime = field(f, 'mimeType');
    if (typeof mime === 'string' && mime.startsWith('application/vnd.google-apps.')) {
      return { ok: false, message: `${name} is a Google document or folder, not a video or audio file.` };
    }
    picks.push({ url: driveFileUrl(id), name, declaredBytes: sizeOf(field(f, 'sizeBytes')) });
  }
  return { ok: true, picks };
}

function dropboxUrl(raw: unknown, allowPrivate: boolean): string | null {
  if (typeof raw !== 'string' || raw.length > 2048) return null;
  let u: URL;
  try { u = new URL(raw); } catch { return null; }
  const local = allowPrivate && LOCAL_HOSTS.test(hostOf(u.hostname));
  if (u.protocol !== 'https:' && !(local && u.protocol === 'http:')) return null;
  if (u.username || u.password || !cloudHostAllowed('dropbox', u.hostname, allowPrivate)) return null;
  if (local) return u.toString();
  // A preview link (www.dropbox.com/s/...) becomes its direct download form.
  const verdict = classifyImportUrl(u.toString());
  return verdict.kind === 'file' ? verdict.url : null;
}

/** Dropbox Chooser results: [{link, name, bytes, isDir}]. Links must be on Dropbox's own hosts. */
export function parseDropboxPicks(raw: unknown, allowPrivate: boolean): PickVerdict {
  const list = listOf(raw);
  if (typeof list === 'string') return { ok: false, message: list };
  const picks: CloudPick[] = [];
  for (const f of list) {
    if (field(f, 'isDir') === true) return { ok: false, message: 'Folders cannot be imported. Choose the files inside.' };
    const url = dropboxUrl(field(f, 'link'), allowPrivate);
    if (!url) return { ok: false, message: 'That is not a Dropbox file link. Choose the file again from Dropbox.' };
    picks.push({ url, name: cleanName(field(f, 'name'), 'Dropbox file'), declaredBytes: sizeOf(field(f, 'bytes')) });
  }
  return { ok: true, picks };
}

/** The Google Picker's app id is the Cloud project number, the digits before the first dash of the OAuth client id. */
export function pickerAppId(clientId: string): string | null {
  const m = clientId.match(/^(\d{4,20})-[a-z0-9]+\.apps\.googleusercontent\.com$/);
  return m ? m[1] : null;
}

/** The download rules for an import: Drive and Dropbox stay on their own hosts; only the Drive API host gets the token. */
export function cloudPolicy(source: CloudSource | 'link', maxBytes: number, driveToken: string | null, allowPrivate: boolean): FetchPolicy {
  const base = defaultPolicy(maxBytes, allowPrivate);
  if (source === 'link') return base;
  const auth = source === 'drive' && driveToken ? `Bearer ${driveToken}` : null;
  return {
    ...base,
    allowHost: (host) => cloudHostAllowed(source, host, allowPrivate),
    ...(auth ? { authFor: (host: string) => (driveAuthHost(host) ? auth : null) } : {}),
  };
}
