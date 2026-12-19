import { apiOrigin } from '../api-config';
import { HttpFailure } from './retry';

/**
 * The REST calls of a resumable upload (backend /api/uploads/multipart) and the
 * one-request route for small files (POST /api/upload). Failures carry their
 * HTTP status (lib/upload/retry decides what to try again); no answer at all
 * stays a TypeError from fetch.
 */

/**
 * Set on the phone page behind a "From your phone" link (app/u/[token]): every
 * upload request then carries the link (X-Upload-Token) instead of a sign-in,
 * and the server limits it to that link's show (backend middleware/phoneUploadAuth).
 */
let uploadToken: string | null = null;
export function setUploadLink(token: string | null): void { uploadToken = token; }
export const sendingWithLink = (): boolean => uploadToken !== null || cameraKey !== null;

/**
 * Set on a phone used as someone's camera (app/c/[token]): its take segments
 * and take declaration carry the device key (X-Camera-Key) instead of a
 * sign-in; the server limits it to its own stream of its own session's takes.
 */
let cameraKey: string | null = null;
export function setCameraKey(key: string | null): void { cameraKey = key; }
/** The phone camera's header, for the take calls (lib/recording/takeDeclare.ts); empty everywhere else. */
export const cameraHeaders = (): Record<string, string> => (cameraKey ? { 'X-Camera-Key': cameraKey } : {});

const authHeaders = (): Record<string, string> => {
  if (cameraKey) return { 'X-Camera-Key': cameraKey };
  if (uploadToken) return { 'X-Upload-Token': uploadToken };
  const token = typeof window !== 'undefined' ? localStorage.getItem('token') : null;
  return token ? { Authorization: `Bearer ${token}` } : {};
};

export async function multipartRest<T>(path: string, method: string, body?: unknown): Promise<T> {
  const res = await fetch(`${apiOrigin()}/api/uploads/multipart${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...authHeaders() },
    credentials: uploadToken || cameraKey ? 'omit' : 'include',
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const json = (await res.json().catch(() => ({}))) as { message?: string };
  if (!res.ok) throw new HttpFailure(json.message || `Upload request failed (${res.status})`, res.status);
  return json as T;
}

/** A stopped upload the server still holds (GET /api/uploads/multipart). */
export interface PausedUpload {
  uploadId: string;
  projectId: string;
  projectName: string;
  multitrack: string | null;
  fileName: string;
  fileSize: number;
  totalParts: number;
  partSize: number;
  fingerprint: string | null;
  parts: Array<{ partNumber: number; size: number }>;
  uploadedBytes: number;
  updatedAt: string;
  expiresAt: string;
}

export async function listPausedUploads(): Promise<PausedUpload[]> {
  const r = await multipartRest<{ success?: boolean; uploads?: PausedUpload[] }>('', 'GET');
  return Array.isArray(r.uploads) ? r.uploads : [];
}

/** Discard: the server aborts the multipart upload in R2 and forgets it. */
export async function discardUpload(uploadId: string): Promise<void> {
  await multipartRest(`/${encodeURIComponent(uploadId)}`, 'DELETE');
}

/** A file small enough for one request. */
/** Resolves with the new recording's id (null when the server did not say). */
export async function sendSmallFile(file: File, projectId: string, multitrack?: string): Promise<string | null> {
  const form = new FormData();
  // Text fields before the file, so the server has them when the file arrives.
  form.append('projectId', projectId);
  form.append('name', file.name);
  if (multitrack) form.append('multitrack', multitrack);
  form.append('file', file);
  const r = await fetch(`${apiOrigin()}/api/upload`, { method: 'POST', credentials: 'include', headers: authHeaders(), body: form });
  if (!r.ok) throw new HttpFailure(((await r.json().catch(() => ({}))) as { message?: string }).message || 'Upload failed', r.status);
  const body = (await r.json().catch(() => ({}))) as { recordingId?: unknown };
  return typeof body.recordingId === 'string' ? body.recordingId : null;
}

/** PUT one part to its presigned address; resolves with its ETag. `track` lets a pause abort it. */
export function putPart(url: string, blob: Blob, onLoaded: (bytes: number) => void, track: (xhr: XMLHttpRequest | null) => void): Promise<string> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    track(xhr);
    const done = (fn: () => void) => { track(null); fn(); };
    xhr.upload.addEventListener('progress', (e) => { if (e.lengthComputable) onLoaded(e.loaded); });
    xhr.addEventListener('load', () => done(() => {
      if (xhr.status < 200 || xhr.status >= 300) { reject(new HttpFailure(`Part upload failed (${xhr.status})`, xhr.status)); return; }
      const etag = xhr.getResponseHeader('ETag');
      if (etag) resolve(etag.replace(/"/g, ''));
      else reject(new HttpFailure('No ETag in response (is ETag exposed by the bucket CORS rule?)', 400));
    }));
    xhr.addEventListener('error', () => done(() => reject(new HttpFailure('Network error during upload', undefined))));
    xhr.addEventListener('abort', () => done(() => reject(new HttpFailure('Upload aborted', undefined))));
    xhr.open('PUT', url);
    xhr.send(blob);
  });
}
