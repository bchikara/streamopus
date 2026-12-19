'use client';

import { logger } from '@/lib/logger';

/**
 * The Google Drive and Dropbox pickers for Add recordings (backend
 * services/urlImport/cloudSources.ts). Both are the services' own choosers in
 * a popup, the pattern Descript, Kapwing and VEED use for "import from the
 * cloud": the person picks files in a window they know, Cue never browses
 * their storage.
 *
 * Google Drive: a token for the drive.file scope only (Cue sees just the files
 * picked; no restricted-scope review), asked through Google Identity Services
 * each time, never refreshed or kept. The Picker's app id grants those files to
 * Cue's Cloud project so the server can download them with that token.
 * Dropbox: the Chooser gives direct links (about 4 hours); no token at all.
 */

export interface DriveConfig { apiKey: string; clientId: string; appId: string }
export interface DropboxConfig { appKey: string }
export interface CloudConfig { drive: DriveConfig | null; dropbox: DropboxConfig | null }

export interface DrivePick { id: string; name: string; mimeType?: string; sizeBytes?: number }
export interface DropboxPick { link: string; name: string; bytes: number; isDir?: boolean }

/** Matches the server's MAX_PICKS. */
export const MAX_CLOUD_FILES = 10;

const DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive.file';
const GAPI_SRC = 'https://apis.google.com/js/api.js';
const GSI_SRC = 'https://accounts.google.com/gsi/client';
const DROPINS_SRC = 'https://www.dropbox.com/static/api/2/dropins.js';
const MEDIA_MIME = [
  'video/mp4', 'video/quicktime', 'video/webm', 'video/x-matroska', 'video/x-msvideo', 'video/mpeg',
  'audio/mpeg', 'audio/mp4', 'audio/x-m4a', 'audio/wav', 'audio/x-wav', 'audio/flac', 'audio/ogg', 'audio/aac', 'audio/webm',
].join(',');

export class PickerError extends Error {}

const loads = new Map<string, Promise<void>>();

/** Adds a script once; resolves when it ran, rejects in plain words when it could not load. */
function loadScript(src: string, attrs: Record<string, string> = {}): Promise<void> {
  const known = loads.get(src);
  if (known) return known;
  const p = new Promise<void>((resolve, reject) => {
    const s = document.createElement('script');
    s.src = src; s.async = true;
    for (const [k, v] of Object.entries(attrs)) s.setAttribute(k, v);
    s.onload = () => resolve();
    s.onerror = () => { loads.delete(src); reject(new PickerError('The picker could not load. Check your connection or ad blocker, then try again.')); };
    document.body.appendChild(s);
  });
  loads.set(src, p);
  return p;
}

async function loadGooglePicker(): Promise<void> {
  if (!window.google?.accounts?.oauth2) await loadScript(GSI_SRC);
  if (window.google?.picker) return;
  await loadScript(GAPI_SRC);
  await new Promise<void>((resolve, reject) => {
    if (!window.gapi) { reject(new PickerError('Google Drive could not load. Try again.')); return; }
    window.gapi.load('picker', () => resolve());
  });
}

/** A fresh drive.file token from Google's own consent popup. Never stored. */
function driveToken(clientId: string): Promise<string> {
  const oauth2 = window.google?.accounts?.oauth2;
  if (!oauth2) return Promise.reject(new PickerError('Google sign-in could not load. Try again.'));
  return new Promise((resolve, reject) => {
    const client = oauth2.initTokenClient({
      client_id: clientId,
      scope: DRIVE_SCOPE,
      callback: (r) => {
        if (r.access_token) resolve(r.access_token);
        else reject(new PickerError(r.error === 'access_denied' ? 'Google Drive access was not allowed.' : 'Google sign-in did not finish. Try again.'));
      },
      error_callback: (e) => reject(new PickerError(e.type === 'popup_closed' ? '' : 'The Google window was blocked or closed. Allow pop-ups for this site and try again.')),
    });
    client.requestAccessToken({ prompt: '' });
  });
}

/** Opens Google sign-in, then the Drive picker; null when the person closes it. */
export async function pickFromDrive(config: DriveConfig): Promise<{ token: string; files: DrivePick[] } | null> {
  await loadGooglePicker();
  const token = await driveToken(config.clientId);
  const picker = window.google?.picker;
  if (!picker) throw new PickerError('Google Drive could not load. Try again.');
  return new Promise((resolve) => {
    const view = new picker.DocsView(picker.ViewId.DOCS).setMimeTypes(MEDIA_MIME).setIncludeFolders(true).setSelectFolderEnabled(false);
    new picker.PickerBuilder()
      .addView(view)
      .enableFeature(picker.Feature.MULTISELECT_ENABLED)
      .setMaxItems(MAX_CLOUD_FILES)
      .setOAuthToken(token)
      .setDeveloperKey(config.apiKey)
      .setAppId(config.appId)
      .setTitle('Choose video or audio to add')
      .setCallback((data) => {
        if (data.action === picker.Action.CANCEL) { resolve(null); return; }
        if (data.action !== picker.Action.PICKED) return;
        const files = (data.docs ?? []).map((d) => ({ id: d.id, name: d.name ?? 'Google Drive file', mimeType: d.mimeType, sizeBytes: d.sizeBytes }));
        resolve(files.length ? { token, files } : null);
      })
      .build()
      .setVisible(true);
  });
}

/** Opens the Dropbox Chooser; null when the person closes it. */
export async function pickFromDropbox(config: DropboxConfig, maxBytes?: number): Promise<DropboxPick[] | null> {
  if (!window.Dropbox) await loadScript(DROPINS_SRC, { id: 'dropboxjs', 'data-app-key': config.appKey });
  const dropbox = window.Dropbox;
  if (!dropbox) throw new PickerError('Dropbox could not load. Try again.');
  return new Promise((resolve) => {
    dropbox.choose({
      linkType: 'direct',
      multiselect: true,
      folderselect: false,
      extensions: ['video', 'audio'],
      ...(maxBytes ? { sizeLimit: maxBytes } : {}),
      success: (files) => {
        if (files.length > MAX_CLOUD_FILES) logger.warn('Dropbox chooser returned more files than allowed', { count: files.length });
        resolve(files.map((f) => ({ link: f.link, name: f.name, bytes: f.bytes, isDir: f.isDir })));
      },
      cancel: () => resolve(null),
    });
  });
}
