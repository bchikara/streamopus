import { API_BASE_URL } from '@/lib/api-config';
import type { ExportChoice, ExportFile, ExportView } from './exports';
import { bodyOf } from './exports';
import { CODECS, type Codec } from './exportOptions';

/**
 * The export calls (backend controllers/editExportController.ts). Each
 * answers with the HTTP status so the screen can say what happened; status 0
 * means no answer at all (offline, server restarting).
 */

interface Answer<T> { status: number; body: (Partial<T> & { success?: boolean; message?: string }) | null }

async function call<T>(method: string, path: string, body?: unknown): Promise<Answer<T>> {
  try {
    const res = await fetch(`${API_BASE_URL}${path}`, { method, credentials: 'include', headers: { 'Content-Type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) });
    return { status: res.status, body: (await res.json().catch(() => null)) as Answer<T>['body'] };
  } catch {
    return { status: 0, body: null };
  }
}

export type StartReply = { ok: true; export: ExportView; alreadyRunning: boolean } | { ok: false; status: number; message?: string };

/** Starts an export of the edit as it is saved at `rev` (the revision the editor just saved); the server refuses when it holds a different one. */
export async function startExport(editId: string, choice: ExportChoice, rev: number): Promise<StartReply> {
  const r = await call<{ export: ExportView; alreadyRunning: boolean }>('POST', `/api/edits/${editId}/exports`, { ...bodyOf(choice), rev });
  if ((r.status === 202 || r.status === 200) && r.body?.export) return { ok: true, export: r.body.export, alreadyRunning: r.body.alreadyRunning === true };
  return { ok: false, status: r.status, message: r.body?.message };
}

/** The edit's exports, newest first. Null when they could not be loaded. */
export async function listExports(editId: string): Promise<ExportView[] | null> {
  const r = await call<{ exports: ExportView[] }>('GET', `/api/edits/${editId}/exports`);
  return r.status === 200 && Array.isArray(r.body?.exports) ? r.body.exports : null;
}

export interface DownloadLink extends ExportFile { url: string }

/** Fresh links to the finished files (good for an hour; asked for at the click, never kept). */
export async function downloadLinks(exportId: string): Promise<{ files: DownloadLink[] } | { message: string }> {
  const r = await call<{ files: DownloadLink[] }>('GET', `/api/exports/${exportId}/download`);
  if (r.status === 200 && Array.isArray(r.body?.files) && r.body.files.length > 0) return { files: r.body.files };
  if (r.status === 404) return { message: 'This export does not exist any more.' };
  if (r.status === 409) return { message: r.body?.message ?? 'This export is not ready yet.' };
  // The workspace needs this export approved before it is downloaded (Settings > Team).
  if (r.status === 403 && r.body?.message) return { message: r.body.message };
  return { message: r.status === 0 ? 'No connection to Cue. Check your internet and try again.' : 'The download could not be started. Try again.' };
}

/**
 * Whether the saved edit can be exported in 4K, with the reason when not, and the codecs this server can make
 * (absent from an older server); null when the server did not answer.
 */
/** `locked`: codecs the plan does not include (ProRes and DNxHR below Pro), with `lockedWhy` to say so. */
export async function fourKCheck(editId: string): Promise<{ ok: boolean; why?: string; codecs?: Codec[]; locked?: Codec[]; lockedWhy?: string } | null> {
  const r = await call<{ fourK: { ok: boolean; why?: string }; codecs: unknown; locked?: unknown; lockedWhy?: unknown }>('GET', `/api/edits/${editId}/exports/sharpness`);
  const answer = r.body?.fourK;
  const known = (list: unknown): Codec[] | undefined => (Array.isArray(list) ? list.filter((c): c is Codec => CODECS.some((k) => k.id === c)) : undefined);
  const codecs = known(r.body?.codecs);
  const locked = known(r.body?.locked);
  const lockedWhy = typeof r.body?.lockedWhy === 'string' ? r.body.lockedWhy : undefined;
  if (r.status !== 200 || !answer || typeof answer.ok !== 'boolean') return null;
  return { ok: answer.ok, ...(typeof answer.why === 'string' ? { why: answer.why } : {}), ...(codecs ? { codecs } : {}), ...(locked?.length ? { locked } : {}), ...(lockedWhy ? { lockedWhy } : {}) };
}

export async function cancelExport(exportId: string): Promise<ExportView | null> {
  const r = await call<{ export: ExportView }>('POST', `/api/exports/${exportId}/cancel`);
  return r.status === 200 && r.body?.export ? r.body.export : null;
}

/** True when the export is gone (deleted now, or already). */
export async function deleteExport(exportId: string): Promise<boolean> {
  const r = await call<object>('DELETE', `/api/exports/${exportId}`);
  return r.status === 200 || r.status === 404;
}

/**
 * Saves a finished export's chapters as a Podcasting 2.0 chapters file (GET /api/exports/:id/chapters.json,
 * application/json+chapters, version 1.2.0) named after the audio file ("Episode.mp3" -> "Episode.chapters.json",
 * the server's name; built here because a cross-origin answer hides Content-Disposition). Returns what went wrong, or ''.
 */
export async function saveChaptersJson(exportId: string, fileName: string): Promise<string> {
  try {
    const res = await fetch(`${API_BASE_URL}/api/exports/${exportId}/chapters.json`, { credentials: 'include' });
    if (!res.ok) return res.status === 404 ? 'This export does not exist any more.' : 'The chapters file could not be made. Try again.';
    const name = `${fileName.replace(/\.[a-z0-9]{1,5}$/i, '') || 'chapters'}.chapters.json`;
    const url = URL.createObjectURL(await res.blob());
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    return '';
  } catch {
    return 'No connection to Cue. Check your internet and try again.';
  }
}
