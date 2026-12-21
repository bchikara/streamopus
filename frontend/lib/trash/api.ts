import { API_BASE_URL } from '@/lib/api-config';

/**
 * The Library's Trash and "Download all my content" over REST (backend
 * controllers/trashController.ts, controllers/contentExportController.ts).
 * Each call answers with the HTTP status so the screen can say what happened;
 * status 0 means no answer at all (offline, server restarting).
 */

/** Takes, edits, episodes; and (agent-soft-delete) shows, sessions, posts not yet out, meetings, memory items. */
export type TrashKind = 'take' | 'edit' | 'episode' | 'show' | 'session' | 'post' | 'meeting' | 'memory';

export interface TrashItem {
  kind: TrashKind; id: string; name: string; where: string;
  deletedAt: string; purgeAt: string; daysLeft: number; deletedBy: string | null;
  sizeBytes: number; withEdits: number; canPurge: boolean;
}

export interface TrashList { allowed: boolean; days: number; items: TrashItem[]; sizeBytes: number }

export interface ContentExportView {
  id: string; scope: 'mine' | 'workspace'; workspace: string | null;
  status: 'queued' | 'building' | 'ready' | 'failed' | 'expired';
  progress: { done: number; total: number } | null;
  parts: Array<{ n: number; name: string; sizeBytes: number; files: number }>;
  links: Array<{ n: number; path: string; sizeBytes: number }>;
  totals: { files: number; bytes: number; recordings: number; missing: number } | null;
  error: string | null; createdAt: string; readyAt: string | null; expiresAt: string | null;
}

export interface ContentExports { exports: ContentExportView[]; workspace: { name: string; canExport: boolean; personal: boolean } }

export type Answer<T> = { ok: true; status: number; body: T } | { ok: false; status: number; message: string };

const NO_ANSWER = 'No connection to Cue. Check your internet and try again.';

async function call<T>(method: string, path: string, body?: unknown): Promise<Answer<T>> {
  try {
    const res = await fetch(`${API_BASE_URL}${path}`, {
      method, credentials: 'include',
      ...(body !== undefined ? { body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' } } : {}),
    });
    const json = (await res.json().catch(() => null)) as (T & { message?: string }) | null;
    if (res.ok && json) return { ok: true, status: res.status, body: json };
    return { ok: false, status: res.status, message: json?.message || 'Something went wrong. Try again.' };
  } catch {
    return { ok: false, status: 0, message: NO_ANSWER };
  }
}

const seg = (s: string) => encodeURIComponent(s);

export const trashApi = {
  list: () => call<TrashList>('GET', '/api/trash'),
  restore: (kind: TrashKind, id: string) => call<{ success: boolean }>('POST', `/api/trash/${seg(kind)}/${seg(id)}/restore`),
  purge: (kind: TrashKind, id: string) => call<{ success: boolean }>('DELETE', `/api/trash/${seg(kind)}/${seg(id)}`),
  empty: () => call<{ deleted: number; kept: number }>('DELETE', '/api/trash'),
};

export const contentExportApi = {
  list: () => call<ContentExports>('GET', '/api/content-exports'),
  start: (scope: 'mine' | 'workspace') => call<{ id: string }>('POST', '/api/content-exports', { scope }),
  /** A fresh 10-minute link to one part or large file; the page opens it at once. */
  link: (id: string, what: 'parts' | 'links', n: number) => call<{ url: string }>('GET', `/api/content-exports/${seg(id)}/${what}/${n}?json=1`),
};
