import { API_BASE_URL } from '@/lib/api-config';
import type { Candidate, Design, PreviewInfo, ThumbInfo, ThumbKind } from './design';

/**
 * The thumbnail designer's calls (backend controllers/thumbnailController.ts).
 * Signed in by cookie like every media request, so frames load as plain
 * <img> addresses; the preview and the download come back as pictures.
 */

const base = (kind: ThumbKind, id: string) => `${API_BASE_URL}/api/thumbnails/${kind}/${encodeURIComponent(id)}`;

export type Loaded<T> = { ok: true; value: T } | { ok: false; status: number; message: string };

const NO_CONNECTION = 'No connection to Cue. Check your internet and try again.';

async function json<T>(url: string, init?: RequestInit): Promise<Loaded<T>> {
  try {
    const res = await fetch(url, { credentials: 'include', ...init });
    const body = (await res.json().catch(() => null)) as (T & { message?: string }) | null;
    if (res.ok && body) return { ok: true, value: body };
    return { ok: false, status: res.status, message: body?.message ?? 'Something went wrong. Try again.' };
  } catch {
    return { ok: false, status: 0, message: NO_CONNECTION };
  }
}

export const loadInfo = (kind: ThumbKind, id: string) => json<ThumbInfo>(base(kind, id));

export async function loadCandidates(kind: ThumbKind, id: string): Promise<Loaded<Candidate[]>> {
  const r = await json<{ candidates: Candidate[] }>(`${base(kind, id)}/candidates`);
  return r.ok ? { ok: true, value: Array.isArray(r.value.candidates) ? r.value.candidates : [] } : r;
}

/** Address of one frame as a small JPEG. */
export const frameSrc = (kind: ThumbKind, id: string, t: number) => `${base(kind, id)}/frame?t=${t.toFixed(3)}`;

const post = (url: string, body: unknown, signal?: AbortSignal) =>
  fetch(url, { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal });

function infoOf<T>(res: Response): T | null {
  try { return JSON.parse(res.headers.get('X-Thumb-Info') ?? 'null') as T | null; } catch { return null; }
}

export interface Preview { url: string; info: PreviewInfo | null }

/** The drawn cover as an object URL (revoke it when replaced). Null when the request was replaced by a newer one. */
export async function renderPreview(kind: ThumbKind, id: string, design: Design, signal: AbortSignal): Promise<Loaded<Preview> | null> {
  try {
    const res = await post(`${base(kind, id)}/preview`, { design }, signal);
    if (!res.ok) {
      const body = (await res.json().catch(() => null)) as { message?: string } | null;
      return { ok: false, status: res.status, message: body?.message ?? 'The preview could not be drawn. Try again.' };
    }
    const info = infoOf<PreviewInfo>(res);
    return { ok: true, value: { url: URL.createObjectURL(await res.blob()), info } };
  } catch (e) {
    if ((e as Error).name === 'AbortError') return null;
    return { ok: false, status: 0, message: NO_CONNECTION };
  }
}

export interface Saved { name: string; bytes: number; format: 'png' | 'jpg'; converted: boolean }

/** Downloads the finished file; the server keeps it under 2 MB. */
export async function downloadThumbnail(kind: ThumbKind, id: string, design: Design, format: 'png' | 'jpg', fileName: string): Promise<Loaded<Saved>> {
  try {
    const res = await post(`${base(kind, id)}/download`, { design, format });
    if (!res.ok) return { ok: false, status: res.status, message: 'The file could not be made. Try again.' };
    const info = infoOf<{ format: 'png' | 'jpg'; converted: boolean; bytes: number }>(res);
    const got = info?.format ?? format;
    const name = `${fileName.replace(/[^\w -]+/g, '').trim().slice(0, 60) || 'thumbnail'} thumbnail.${got}`;
    const url = URL.createObjectURL(await res.blob());
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    return { ok: true, value: { name, bytes: info?.bytes ?? 0, format: got, converted: info?.converted ?? false } };
  } catch {
    return { ok: false, status: 0, message: NO_CONNECTION };
  }
}

export interface Applied { url: string; bytes: number; episodeImage: boolean | null }

export const applyThumbnail = (kind: ThumbKind, id: string, design: Design) =>
  json<Applied & { success: boolean }>(`${base(kind, id)}/apply`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ design }) });

/** A stored cover's full address. */
export const coverSrc = (path: string) => `${API_BASE_URL}${path}`;
