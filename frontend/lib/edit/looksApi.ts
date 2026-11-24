import { api } from '@/lib/api';
import { API_BASE_URL } from '@/lib/api-config';
import { logger } from '@/lib/logger';
import { builtinLut, fileIdOf, isBuiltinLook, lutFromLevels, MAX_CUBE_BYTES, type Lut } from './looks';

/**
 * The editor's imported looks (.cube LUTs) over REST (/api/edit-looks; shapes mirror backend
 * controllers/editLookController.ts), and the LUT behind any look id for the preview: a built-in at once, an
 * imported one fetched once and kept. Listeners hear when a fetched LUT arrives, so a tile waiting for it draws.
 */

/** `id` is what an edit stores (`lut:<id>`). `forLog`: made for log footage, likely too strong on a normal camera. */
export interface ImportedLook { id: string; name: string; title: string; size: number; kind: '1d' | '3d'; forLog: boolean; sizeBytes: number; createdAt: string }

type Reply<T> = { success?: boolean; message?: string } & Partial<T>;

export async function listLooks(): Promise<ImportedLook[] | null> {
  const r = (await api.get('/api/edit-looks')) as Reply<{ looks: ImportedLook[] }>;
  return r.success && Array.isArray(r.looks) ? r.looks : null;
}

export async function renameLook(id: string, name: string): Promise<ImportedLook | null> {
  const fileId = fileIdOf(id);
  if (!fileId) return null;
  const r = (await api.patch(`/api/edit-looks/${fileId}`, { name })) as Reply<{ look: ImportedLook }>;
  return r.success && r.look ? r.look : null;
}

/** Answers why not when it cannot be deleted (still used in an edit). */
export async function deleteLook(id: string): Promise<{ ok: boolean; message?: string }> {
  const fileId = fileIdOf(id);
  if (!fileId) return { ok: false };
  const r = (await api.delete(`/api/edit-looks/${fileId}`)) as Reply<object>;
  if (r.success) luts.delete(id);
  return { ok: Boolean(r.success), message: r.message };
}

/** Imports a .cube file. The server reads it and answers why when it is not a LUT it accepts. */
export async function uploadLook(file: File): Promise<{ look?: ImportedLook; message?: string }> {
  if (file.size > MAX_CUBE_BYTES) return { message: 'LUT files can be up to 16 MB.' };
  const form = new FormData();
  form.append('name', file.name);
  form.append('file', file, file.name);
  const token = typeof localStorage !== 'undefined' ? localStorage.getItem('token') : null;
  try {
    const res = await fetch(`${API_BASE_URL}/api/edit-looks`, { method: 'POST', body: form, credentials: 'include', headers: token ? { Authorization: `Bearer ${token}` } : {} });
    const body = (await res.json().catch(() => ({}))) as Reply<{ look: ImportedLook }>;
    return res.status === 201 && body.look ? { look: body.look } : { message: body.message || 'Could not import that look.' };
  } catch (e) {
    logger.warn('looks: upload failed', e);
    return { message: 'Could not import that look. Check the connection and try again.' };
  }
}

/* ------------------------------------------------------------ LUT cache */

const luts = new Map<string, Lut | 'loading' | 'missing'>();
const listeners = new Set<() => void>();

/** Called when an imported LUT has arrived (or failed); returns the unsubscribe. */
export function onLutsChanged(fn: () => void): () => void {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}

function decode(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

async function fetchLut(id: string, fileId: string): Promise<void> {
  try {
    const r = (await api.get(`/api/edit-looks/${fileId}/data`)) as Reply<{ size: number; levels: string }>;
    const lut = r.success && typeof r.size === 'number' && typeof r.levels === 'string' ? lutFromLevels(r.size, decode(r.levels)) : null;
    luts.set(id, lut ?? 'missing');
  } catch (e) {
    logger.warn('looks: could not load a LUT', e);
    luts.set(id, 'missing');
  }
  for (const fn of listeners) fn();
}

/** The LUT of a look id now: a built-in, an imported one already here, or null (asked for, when not yet). */
export function lutNow(id: string): Lut | null {
  if (isBuiltinLook(id)) return builtinLut(id);
  const have = luts.get(id);
  if (have && typeof have !== 'string') return have;
  const fileId = fileIdOf(id);
  if (!have && fileId) { luts.set(id, 'loading'); void fetchLut(id, fileId); }
  return null;
}

/** True when an imported look could not be loaded (deleted, or not this person's). */
export const lutMissing = (id: string): boolean => luts.get(id) === 'missing';
